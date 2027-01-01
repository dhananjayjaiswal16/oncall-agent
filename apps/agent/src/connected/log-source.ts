/** Where a connected application's logs come from. */
export interface LogSource {
  /** What can be searched: services, containers or files. */
  names(): Promise<string[]>;
  /** Recent lines of one of them, oldest first. */
  read(name: string, options: { minutes: number; contains?: string }): Promise<string[]>;
}

export const MAX_LINES = 5000;

export interface UploadedLog {
  name: string;
  content: string;
}

/** Files the operator uploaded. They have no clock of their own, so the window is ignored. */
export const uploadedLogs = (files: UploadedLog[]): LogSource => ({
  names: async () => files.map((file) => file.name),
  read: async (name) =>
    (files.find((file) => file.name === name)?.content.split("\n") ?? []).slice(-MAX_LINES * 4),
});
