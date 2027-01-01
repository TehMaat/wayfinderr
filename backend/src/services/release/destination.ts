/**
 * Where a film goes when it is ready (issue #285): on a server, as always, or released on this
 * machine. Here it waits for its name to be confirmed, paused, and can still be sent to a server.
 * The WEB-DL films and the series have a setting of their own (modules/publish).
 */
import { EventEmitter } from 'events';
import { Upload } from '@prisma/client';
import logger from '../../config/logger.js';
import { db } from '../database.js';
import { jobQueue } from '../jobQueue.js';

export type Destination = 'server' | 'local';
export const isDestination = (value: unknown): value is Destination => value === 'server' || value === 'local';

const KEY = 'release.destination';

export const getDestination = async (): Promise<Destination> => {
  const value = (await db.getSettings([KEY]))[KEY];
  return isDestination(value) ? value : 'server';
};
export const setDestination = async (value: Destination): Promise<void> => {
  if ((await getDestination()) === value) return;
  await db.setSettings({ [KEY]: value });
  logger.info({ destination: value }, 'Where the films go changed');
};

/** A film that waits for its name, and is not an episode or a WEB-DL film: those are paused by their own module. */
export const waitsForName = (upload: Pick<Upload, 'status' | 'releaseStatus'>) => upload.status === 'PAUSED' && upload.releaseStatus === 'CONFIRM';

class FilmReady extends EventEmitter {
  /** A film ready to go: into the upload queue, or paused until its name is confirmed. */
  async send(uploadId: string, filepath: string): Promise<void> {
    if ((await getDestination()) === 'server') {
      await this.upload(uploadId, filepath);
      return;
    }
    await db.updateUpload(uploadId, { status: 'PAUSED', holdMessage: 'Waits for its name to be confirmed, to be released on this machine', releaseStatus: 'CONFIRM', releaseMessage: null, error: null });
    logger.info({ uploadId }, 'A film waits for its name, to be released on this machine');
    this.emit('paused', { uploadId });
  }

  /** On a server, whatever the setting says. */
  async upload(uploadId: string, filepath: string): Promise<void> {
    await jobQueue.enqueueUpload({ uploadId, filepath });
    this.emit('queued', { uploadId });
  }

  /** One that waits for its name goes on a server instead. */
  async uploadPaused(upload: Upload): Promise<void> {
    await db.updateUpload(upload.id, { releaseStatus: null, holdMessage: null, progress: 0, progressBytes: 0n, error: null });
    await this.upload(upload.id, upload.filepath);
  }
}

export const filmReady = new FilmReady();
