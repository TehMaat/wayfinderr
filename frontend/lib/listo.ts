// The user's own list on ListO (issue #234)
import apiClient from './api';

export interface ListoView {
  /** ListO's address, "" while an administrator has not set it. */
  url: string;
  connected: boolean;
  username: string;
  /** Why the last sending stopped, "" when it worked. */
  error: string;
  syncedAt: string | null;
  /** Entries of the plan on the list. */
  entries: number;
  sending: boolean;
  /** Films and series of the plan nobody is known to have added. */
  unclaimed: number;
}

export const listoApi = {
  view: () => apiClient.get<ListoView>('/api/publish/listo'),
  connect: (token: string) => apiClient.put<ListoView>('/api/publish/listo', { token }),
  disconnect: () => apiClient.delete('/api/publish/listo'),
  test: () => apiClient.post<ListoView>('/api/publish/listo/test'),
  sendAll: () => apiClient.post<ListoView>('/api/publish/listo/send-all'),
};
