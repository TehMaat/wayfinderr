import { MergePair, MergePlan, PrismaClient, Prisma, Rip, SourceTorrent, Upload, Server, TorrentClient, User } from '@prisma/client';
import logger from '../config/logger.js';

// Rolls back a change that would leave no active admin
class LastAdminError extends Error {}

export class DatabaseService {
  private prisma = new PrismaClient({
    log: [{ emit: 'event' as const, level: 'error' as const }],
  });

  constructor() {

    this.prisma.$on('error', (e) => {
      logger.error(e, 'Prisma error');
    });
  }

  /**
   * The database shared with the worker thread of the publishing module (issue #205): in WAL
   * mode readers do not wait for a writer, and a writer waits for the other (Prisma's busy
   * timeout, 5 seconds) instead of failing. The mode stays in the file.
   */
  async enableWal(): Promise<void> {
    await this.prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL');
  }

  /** The client, for the modules that keep their own tables (modules/publish) */
  get client(): PrismaClient {
    return this.prisma;
  }

  // Server queries
  async getServers(): Promise<Server[]> {
    return this.prisma.server.findMany();
  }

  async getServerById(id: string): Promise<Server | null> {
    return this.prisma.server.findUnique({ where: { id } });
  }

  async createServer(data: Prisma.ServerCreateInput): Promise<Server> {
    return this.prisma.server.create({ data });
  }

  async updateServer(id: string, data: Prisma.ServerUpdateInput): Promise<Server> {
    return this.prisma.server.update({ where: { id }, data });
  }

  /**
   * The SSH host key kept for a server or a download client (local release), and keeping
   * the first one seen: only while none is kept, so two connections at once cannot
   * replace one another's (issue #102)
   */
  async getSshHostKey(kind: 'server' | 'client', id: string): Promise<string | null> {
    const row =
      kind === 'server'
        ? await this.prisma.server.findUnique({ where: { id }, select: { sshHostKey: true } })
        : await this.prisma.torrentClient.findUnique({ where: { id }, select: { sshHostKey: true } });
    return row?.sshHostKey ?? null;
  }

  async keepSshHostKey(kind: 'server' | 'client', id: string, sshHostKey: string): Promise<boolean> {
    const where = { id, sshHostKey: null };
    const { count } =
      kind === 'server'
        ? await this.prisma.server.updateMany({ where, data: { sshHostKey } })
        : await this.prisma.torrentClient.updateMany({ where, data: { sshHostKey } });
    return count > 0;
  }

  async deleteServer(id: string): Promise<Server> {
    return this.prisma.server.delete({ where: { id } });
  }

  async updateServerCachedSpace(
    id: string,
    freeSpaceBytes: bigint
  ): Promise<Server> {
    return this.prisma.server.update({
      where: { id },
      data: {
        cachedFreeSpaceBytes: freeSpaceBytes,
        lastSpaceCheckAt: new Date(),
      },
    });
  }

  // Upload queries
  // The .torrent files are only sent on their own; the list also leaves out the
  // tracker command's output (up to 64 KB each)
  private uploadFields = (...left: Prisma.UploadScalarFieldEnum[]) =>
    Object.fromEntries(
      Object.values(Prisma.UploadScalarFieldEnum)
        .filter((field) => field !== 'releaseTorrentData' && field !== 'torrentFileData' && !left.includes(field))
        .map((field) => [field, true])
    ) as Record<Prisma.UploadScalarFieldEnum, boolean>;
  private listFields = this.uploadFields('releaseLog');
  private detailFields = this.uploadFields();

  async getUploads(
    limit?: number,
    offset?: number
  ): Promise<{ uploads: Upload[]; total: number }> {
    const [uploads, total] = await Promise.all([
      this.prisma.upload.findMany({
        orderBy: { createdAt: 'desc' },
        take: limit || 50,
        skip: offset || 0,
        select: {
          ...this.listFields,
          server: { select: { id: true, name: true, sshPath: true } },
          localClient: { select: { id: true, name: true } },
        },
      }) as Promise<Upload[]>,
      this.prisma.upload.count(),
    ]);

    return { uploads, total };
  }

  async getUploadById(id: string): Promise<Upload | null> {
    return this.prisma.upload.findUnique({
      where: { id },
      select: {
        ...this.detailFields,
        server: { select: { id: true, name: true, sshPath: true } },
        localClient: { select: { id: true, name: true } },
      },
    }) as Promise<Upload | null>;
  }

  async getUploadTorrent(id: string): Promise<{ name: string; data: Buffer } | null> {
    const upload = await this.prisma.upload.findUnique({
      where: { id },
      select: { releaseTorrentName: true, releaseTorrentData: true },
    });
    return upload?.releaseTorrentName && upload.releaseTorrentData
      ? { name: upload.releaseTorrentName, data: Buffer.from(upload.releaseTorrentData) }
      : null;
  }

  async getSourceTorrentFile(id: string): Promise<{ name: string; data: Buffer } | null> {
    const upload = await this.prisma.upload.findUnique({
      where: { id },
      select: { torrentFileName: true, torrentFileData: true },
    });
    return upload?.torrentFileName && upload.torrentFileData
      ? { name: upload.torrentFileName, data: Buffer.from(upload.torrentFileData) }
      : null;
  }

  async createUpload(data: {
    filename: string;
    filepath: string;
    size: bigint;
    status?: string;
  }): Promise<Upload> {
    return this.prisma.upload.create({ data });
  }

  async updateUpload(id: string, data: Prisma.UploadUncheckedUpdateInput): Promise<Upload> {
    return this.prisma.upload.update({ where: { id }, data, select: this.detailFields }) as Promise<Upload>;
  }

  async getUploadsByStatus(status: string): Promise<Upload[]> {
    return this.prisma.upload.findMany({
      where: { status },
      include: { server: { select: { id: true, name: true, sshPath: true } } },
    });
  }

  async getUploadsByReleaseStatus(releaseStatus: string): Promise<Upload[]> {
    return this.prisma.upload.findMany({ where: { releaseStatus }, orderBy: { updatedAt: 'asc' } });
  }

  /** Uploads whose tracker command printed a TMDB id, not read yet (released before it was kept) */
  async getUploadsWithUnreadTmdb(): Promise<{ id: string; releaseLog: string | null }[]> {
    return this.prisma.upload.findMany({
      where: { tmdbId: null, releaseLog: { contains: "'TMDB ID'" } },
      select: { id: true, releaseLog: true },
    });
  }

  async deleteUpload(id: string): Promise<Upload> {
    return this.prisma.upload.delete({ where: { id } });
  }

  async getUploadStats(): Promise<{
    total: number;
    byStatus: Record<string, number>;
    byServer: Record<string, number>;
    completedBytes: bigint;
  }> {
    const [statusGroups, serverGroups, completed] = await Promise.all([
      this.prisma.upload.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.upload.groupBy({ by: ['serverId'], _count: { _all: true } }),
      this.prisma.upload.aggregate({ where: { status: 'COMPLETED' }, _sum: { size: true } }),
    ]);

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const group of statusGroups) {
      byStatus[group.status] = group._count._all;
      total += group._count._all;
    }

    const byServer: Record<string, number> = {};
    for (const group of serverGroups) {
      if (group.serverId) byServer[group.serverId] = group._count._all;
    }

    return { total, byStatus, byServer, completedBytes: completed._sum.size ?? 0n };
  }

  async getUploadsByTorrentStatus(torrentStatus: string): Promise<Upload[]> {
    return this.prisma.upload.findMany({ where: { torrentStatus } });
  }

  /** Marks every upload waiting on this torrent at once (a disc often gives several MKVs) */
  async updateUploadsByTorrentHash(
    torrentHash: string,
    fromStatuses: string[],
    data: Prisma.UploadUncheckedUpdateManyInput
  ): Promise<string[]> {
    const uploads = await this.prisma.upload.findMany({
      where: { torrentHash, torrentStatus: { in: fromStatuses } },
      select: { id: true },
    });
    await this.prisma.upload.updateMany({ where: { id: { in: uploads.map((u) => u.id) } }, data });
    return uploads.map((u) => u.id);
  }

  // Torrent client queries
  async getTorrentClients(): Promise<TorrentClient[]> {
    return this.prisma.torrentClient.findMany({ orderBy: { createdAt: 'asc' } });
  }

  /** The enabled clients of this machine: not the search-only ones of other machines (issue #85), never changed */
  async getActiveLocalClients(): Promise<TorrentClient[]> {
    return (await this.getTorrentClients()).filter((c) => c.enabled && !c.searchOnly);
  }

  async getTorrentClientById(id: string): Promise<TorrentClient | null> {
    return this.prisma.torrentClient.findUnique({ where: { id } });
  }

  async createTorrentClient(data: Prisma.TorrentClientCreateInput): Promise<TorrentClient> {
    return this.prisma.torrentClient.create({ data });
  }

  async updateTorrentClient(id: string, data: Prisma.TorrentClientUpdateInput): Promise<TorrentClient> {
    return this.prisma.torrentClient.update({ where: { id }, data });
  }

  async deleteTorrentClient(id: string): Promise<TorrentClient> {
    return this.prisma.torrentClient.delete({ where: { id } });
  }

  // Rip queries
  async getRips(): Promise<Rip[]> {
    return this.prisma.rip.findMany({ orderBy: { createdAt: 'desc' } });
  }

  // The rips in the list (not removed from it)
  async getVisibleRips(): Promise<Rip[]> {
    return this.prisma.rip.findMany({ where: { hidden: false }, orderBy: { createdAt: 'desc' } });
  }

  async getRipById(id: string): Promise<Rip | null> {
    return this.prisma.rip.findUnique({ where: { id } });
  }

  async getRipsByStatus(statuses: string[], visibleOnly = false): Promise<Rip[]> {
    return this.prisma.rip.findMany({
      where: { status: { in: statuses }, ...(visibleOnly ? { hidden: false } : {}) },
      orderBy: { createdAt: 'asc' },
    });
  }

  async createRip(data: Prisma.RipCreateInput): Promise<Rip> {
    return this.prisma.rip.create({ data });
  }

  async updateRip(id: string, data: Prisma.RipUpdateInput): Promise<Rip> {
    return this.prisma.rip.update({ where: { id }, data });
  }

  /** Updates the rip only if it still matches `where` (null otherwise): it may have changed meanwhile. */
  async updateRipIf(id: string, where: Prisma.RipWhereInput, data: Prisma.RipUpdateManyMutationInput): Promise<Rip | null> {
    const { count } = await this.prisma.rip.updateMany({ where: { ...where, id }, data });
    return count ? this.prisma.rip.findUnique({ where: { id } }) : null;
  }

  // The rip that produced this file (the uploaded MKV)
  async getRipByOutputFile(outputFile: string): Promise<Rip | null> {
    return this.prisma.rip.findFirst({ where: { outputFile }, orderBy: { updatedAt: 'desc' } });
  }

  // Every rip that produced this file: the parts of a join share it
  async getRipsByOutputFile(outputFile: string): Promise<Rip[]> {
    return this.prisma.rip.findMany({ where: { outputFile } });
  }

  // A file renamed (the inputs of a merge): the rips that made it and the pairs that read it follow
  async moveFileReferences(from: string, to: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.rip.updateMany({ where: { outputFile: from }, data: { outputFile: to } }),
      this.prisma.mergePair.updateMany({ where: { fileA: from }, data: { fileA: to } }),
      this.prisma.mergePair.updateMany({ where: { fileB: from }, data: { fileB: to } }),
    ]);
  }

  // Every rip of one download (a film can span several discs)
  async getRipsByDownloadName(downloadName: string): Promise<Rip[]> {
    return this.prisma.rip.findMany({ where: { downloadName } });
  }

  // The parts of a join, in order
  async getRipsByJoinId(joinId: string): Promise<Rip[]> {
    return this.prisma.rip.findMany({ where: { joinId }, orderBy: { joinPart: 'asc' } });
  }

  async deleteRip(id: string): Promise<Rip> {
    return this.prisma.rip.delete({ where: { id } });
  }

  // Rips whose archive is unpacked somewhere (or being unpacked)
  async getUnpackedRips(): Promise<Rip[]> {
    return this.prisma.rip.findMany({ where: { unpackedTo: { not: null } }, orderBy: { createdAt: 'asc' } });
  }

  // The rip's file goes to the upload queue: both or neither, even on a crash
  async updateRipWithUpload(
    id: string,
    data: Prisma.RipUpdateInput,
    upload: { filename: string; filepath: string; size: bigint }
  ): Promise<{ rip: Rip; upload: Upload }> {
    const [created, rip] = await this.prisma.$transaction([
      this.prisma.upload.create({ data: { ...upload, status: 'PENDING' } }),
      this.prisma.rip.update({ where: { id }, data }),
    ]);
    return { rip, upload: created };
  }

  // The server copy of an upload has the same file name
  async isUploadFileNameUsed(filename: string): Promise<boolean> {
    return (await this.prisma.upload.count({ where: { filename } })) > 0;
  }

  async getUploadByPath(filepath: string): Promise<Upload | null> {
    return this.prisma.upload.findFirst({ where: { filepath }, orderBy: { createdAt: 'desc' } });
  }

  // The held files whose film is ripped again (issue #184): each waits for the new file of its rip
  async getUploadsRippedAgain(): Promise<Upload[]> {
    return this.prisma.upload.findMany({ where: { status: 'HELD', ripAgainId: { not: null } }, select: this.detailFields }) as Promise<
      Upload[]
    >;
  }

  // The held file waiting for the new file of this rip (a join: its first part)
  async getUploadWaitingRip(ripId: string): Promise<Upload | null> {
    return this.prisma.upload.findFirst({ where: { status: 'HELD', ripAgainId: ripId }, select: this.detailFields }) as Promise<Upload | null>;
  }

  // The held file waiting for the new file that arrived at this path
  async getUploadRippedAgain(filepath: string): Promise<Upload | null> {
    return this.prisma.upload.findFirst({ where: { filepath, status: 'HELD', ripAgainId: { not: null } }, select: this.detailFields }) as Promise<
      Upload | null
    >;
  }

  // Settings (key/value)
  async getSettings(keys: string[]): Promise<Record<string, string>> {
    const rows = await this.prisma.setting.findMany({ where: { key: { in: keys } } });
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }

  async setSettings(values: Record<string, string>): Promise<void> {
    await this.prisma.$transaction(
      Object.entries(values).map(([key, value]) =>
        this.prisma.setting.upsert({ where: { key }, create: { key, value }, update: { value } })
      )
    );
  }

  // Creates the setting only if it is missing; returns the stored value either way
  async getOrCreateSetting(key: string, create: () => string): Promise<string> {
    const existing = await this.prisma.setting.findUnique({ where: { key } });
    if (existing) return existing.value;
    try {
      return (await this.prisma.setting.create({ data: { key, value: create() } })).value;
    } catch (error) {
      // Created concurrently by another request
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return (await this.prisma.setting.findUniqueOrThrow({ where: { key } })).value;
      }
      throw error;
    }
  }

  // Adds 1 to a numeric setting (1 when missing) and writes the other values in
  // the same transaction; returns the new number
  async incrementSetting(key: string, values: Record<string, string> = {}): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      const current = Number((await tx.setting.findUnique({ where: { key } }))?.value ?? 1);
      const next = String((Number.isFinite(current) ? current : 1) + 1);
      for (const [name, value] of Object.entries({ ...values, [key]: next })) {
        await tx.setting.upsert({ where: { key: name }, create: { key: name, value }, update: { value } });
      }
      return next;
    });
  }

  async deleteSettings(keys: string[]): Promise<void> {
    await this.prisma.setting.deleteMany({ where: { key: { in: keys } } });
  }

  // Users (services/auth.ts, issue #183)
  async getUsers(): Promise<User[]> {
    return this.prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async countUsers(where: Prisma.UserWhereInput = {}): Promise<number> {
    return this.prisma.user.count({ where });
  }

  async getUserById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async getUserByOidc(oidcIssuer: string, oidcSubject: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { oidcIssuer_oidcSubject: { oidcIssuer, oidcSubject } } });
  }

  async getUserByApiKey(apiKey: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { apiKey } });
  }

  /** The user with this name, whatever its letter case (two names differing only in case are refused). */
  async getUserByName(username: string): Promise<User | null> {
    const wanted = username.toLowerCase();
    return (await this.prisma.user.findMany()).find((user) => user.username.toLowerCase() === wanted) ?? null;
  }

  async createUser(data: Prisma.UserCreateInput): Promise<User> {
    return this.prisma.user.create({ data });
  }

  /** The first user, only while there is none: two setups at once cannot both create one. */
  async createFirstUser(data: Prisma.UserCreateInput): Promise<User | null> {
    return this.prisma.$transaction(async (tx) => ((await tx.user.count()) > 0 ? null : tx.user.create({ data })));
  }

  async updateUser(id: string, data: Prisma.UserUpdateInput): Promise<User> {
    return this.prisma.user.update({ where: { id }, data });
  }

  /**
   * Changes a user only if at least one other active admin is left afterwards; returns null
   * (and changes nothing) when it would remove the last one.
   */
  async updateUserKeepingAdmin(id: string, data: Prisma.UserUpdateInput): Promise<User | null> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id }, data });
      const admins = await tx.user.count({ where: { role: 'ADMIN', disabled: false } });
      if (admins === 0) throw new LastAdminError();
      return user;
    }).catch((error) => {
      if (error instanceof LastAdminError) return null;
      throw error;
    });
  }

  /** Deletes a user unless it is the last active admin; false when refused. */
  async deleteUserKeepingAdmin(id: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.user.delete({ where: { id } });
      if ((await tx.user.count({ where: { role: 'ADMIN', disabled: false } })) === 0) throw new LastAdminError();
      return true;
    }).catch((error) => {
      if (error instanceof LastAdminError) return false;
      throw error;
    });
  }

  async deleteAllUsers(): Promise<void> {
    await this.prisma.user.deleteMany();
  }

  // Merge pairs (services/merge/pairs.ts)
  async getMergePairs(): Promise<MergePair[]> {
    return this.prisma.mergePair.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async getMergePairsByStatus(statuses: string[]): Promise<MergePair[]> {
    return this.prisma.mergePair.findMany({ where: { status: { in: statuses } }, orderBy: { createdAt: 'asc' } });
  }

  async getMergePairById(id: string): Promise<MergePair | null> {
    return this.prisma.mergePair.findUnique({ where: { id } });
  }

  // The pairs an upload is part of
  async getMergePairsOfUpload(uploadId: string): Promise<MergePair[]> {
    return this.prisma.mergePair.findMany({ where: { OR: [{ uploadAId: uploadId }, { uploadBId: uploadId }] } });
  }

  // The pairs whose merged file is this upload
  async getMergePairsByOutputUpload(uploadId: string): Promise<MergePair[]> {
    return this.prisma.mergePair.findMany({ where: { outputUploadId: uploadId } });
  }

  async createMergePair(data: Prisma.MergePairUncheckedCreateInput): Promise<MergePair> {
    return this.prisma.mergePair.create({ data });
  }

  async updateMergePair(id: string, data: Prisma.MergePairUncheckedUpdateInput): Promise<MergePair> {
    return this.prisma.mergePair.update({ where: { id }, data });
  }

  async deleteMergePair(id: string): Promise<void> {
    await this.prisma.mergePair.delete({ where: { id } });
  }

  // Pairs planned before their files arrive (services/merge/plans.ts)
  async getMergePlans(): Promise<MergePlan[]> {
    return this.prisma.mergePlan.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async getMergePlansByStatus(statuses: string[]): Promise<MergePlan[]> {
    return this.prisma.mergePlan.findMany({ where: { status: { in: statuses } }, orderBy: { createdAt: 'asc' } });
  }

  async getMergePlanById(id: string): Promise<MergePlan | null> {
    return this.prisma.mergePlan.findUnique({ where: { id } });
  }

  /** The version the release plan gives a film that arrived as a WEB-DL (issue #237): null not one, or not chosen */
  async getWebFilmVersion(uploadId: string): Promise<string | null> {
    const web = await this.prisma.publishWebFilm.findUnique({ where: { uploadId }, select: { tmdbId: true } });
    if (!web?.tmdbId) return null;
    return (await this.prisma.publishPlanEntry.findUnique({ where: { tmdbId: web.tmdbId }, select: { version: true } }))?.version ?? null;
  }

  /** Whether its file is being joined for Dolby Vision 8.1 with a disc's, or a WEB-DL's (issue #272): it must stay. */
  async uploadInDvJoin(uploadId: string): Promise<boolean> {
    return (await this.prisma.publishDvPair.count({ where: { OR: [{ baseUploadId: uploadId }, { dvUploadId: uploadId }], join: { status: 'JOINING' } } })) > 0;
  }

  /** The upload of the disc's file a joined one was made from (issue #272); null for any other upload. */
  async getDvBaseOf(outputUploadId: string): Promise<Upload | null> {
    const pair = await this.prisma.publishDvPair.findFirst({ where: { outputUploadId }, select: { baseUploadId: true } });
    return pair ? this.getUploadById(pair.baseUploadId) : null;
  }

  async isDvOutput(uploadId: string): Promise<boolean> {
    return (await this.prisma.publishDvPair.count({ where: { outputUploadId: uploadId } })) > 0;
  }

  // The plans an upload is a side of
  async getMergePlansOfUpload(uploadId: string): Promise<MergePlan[]> {
    return this.prisma.mergePlan.findMany({ where: { OR: [{ uploadAId: uploadId }, { uploadBId: uploadId }] } });
  }

  // The plan a pair was created from
  async getMergePlanByPairId(pairId: string): Promise<MergePlan | null> {
    return this.prisma.mergePlan.findFirst({ where: { pairId } });
  }

  async createMergePlan(data: Prisma.MergePlanUncheckedCreateInput): Promise<MergePlan> {
    return this.prisma.mergePlan.create({ data });
  }

  async updateMergePlan(id: string, data: Prisma.MergePlanUncheckedUpdateInput): Promise<MergePlan> {
    return this.prisma.mergePlan.update({ where: { id }, data });
  }

  async deleteMergePlan(id: string): Promise<boolean> {
    return (await this.prisma.mergePlan.deleteMany({ where: { id } })).count > 0;
  }

  // Source torrents' .torrent files sent before their upload (services/sourceTorrents.ts)
  private sourceTorrentFields = Object.fromEntries(
    Object.values(Prisma.SourceTorrentScalarFieldEnum)
      .filter((field) => field !== 'data')
      .map((field) => [field, true])
  ) as Record<Prisma.SourceTorrentScalarFieldEnum, boolean>;

  async getSourceTorrents(): Promise<Omit<SourceTorrent, 'data'>[]> {
    return this.prisma.sourceTorrent.findMany({ select: this.sourceTorrentFields, orderBy: { createdAt: 'desc' } });
  }

  async getSourceTorrent(infoHash: string): Promise<SourceTorrent | null> {
    return this.prisma.sourceTorrent.findUnique({ where: { infoHash } });
  }

  // Its version and who sent it, without the file (release/versionSources.ts)
  async getSourceTorrentVersion(infoHash: string): Promise<Pick<SourceTorrent, 'version' | 'origin' | 'fileName'> | null> {
    return this.prisma.sourceTorrent.findUnique({
      where: { infoHash },
      select: { version: true, origin: true, fileName: true },
    });
  }

  async getSourceTorrentsByNames(names: string[]): Promise<SourceTorrent[]> {
    return names.length ? this.prisma.sourceTorrent.findMany({ where: { name: { in: names } } }) : [];
  }

  async upsertSourceTorrent(
    infoHash: string,
    create: Omit<Prisma.SourceTorrentCreateInput, 'infoHash'>,
    update: Prisma.SourceTorrentUpdateInput
  ): Promise<void> {
    await this.prisma.sourceTorrent.upsert({ where: { infoHash }, create: { infoHash, ...create }, update, select: { infoHash: true } });
  }

  async markSourceTorrentAttached(infoHash: string): Promise<void> {
    await this.prisma.sourceTorrent.updateMany({ where: { infoHash }, data: { attachedAt: new Date() } });
  }

  async deleteSourceTorrent(infoHash: string): Promise<boolean> {
    return (await this.prisma.sourceTorrent.deleteMany({ where: { infoHash } })).count > 0;
  }

  // The uploads whose source torrent has one of these hashes, by hash (lowercase)
  async getUploadIdsByTorrentHashes(hashes: string[]): Promise<Record<string, string[]>> {
    if (hashes.length === 0) return {};
    const variants = [...new Set(hashes.flatMap((h) => [h.toLowerCase(), h.toUpperCase()]))];
    const uploads = await this.prisma.upload.findMany({
      where: { torrentHash: { in: variants } },
      select: { id: true, torrentHash: true },
      orderBy: { createdAt: 'asc' },
    });
    const out: Record<string, string[]> = {};
    for (const { id, torrentHash } of uploads) (out[torrentHash!.toLowerCase()] ??= []).push(id);
    return out;
  }

  async getUploadsByTorrentHash(hash: string): Promise<Upload[]> {
    return this.prisma.upload.findMany({
      where: { torrentHash: { in: [hash.toLowerCase(), hash.toUpperCase()] } },
      select: this.detailFields,
    }) as Promise<Upload[]>;
  }

  /** Uploads released on a server or on a client's machine (see seeding.ts) */
  async getReleasedUploads(): Promise<Upload[]> {
    return this.prisma.upload.findMany({
      where: { OR: [{ releaseTorrentHash: { not: null } }, { localClientId: { not: null } }] },
      select: this.detailFields,
    }) as Promise<Upload[]>;
  }

  // Uploads whose file is under this folder, or is this file
  async getUploadsByPathPrefix(prefix: string): Promise<Upload[]> {
    return this.prisma.upload.findMany({ where: { filepath: { startsWith: prefix } }, select: this.detailFields }) as Promise<
      Upload[]
    >;
  }

  async disconnect(): Promise<void> {
    await this.prisma.$disconnect();
  }
}

export const db = new DatabaseService();
