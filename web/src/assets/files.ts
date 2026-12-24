/** The server has no such file. */
export class Missing extends Error {}

/** Where the files of one server come from. */
export interface Files {
  /** The PNG of a face. */
  face(number: number): Promise<Uint8Array>;
  /** One of the lists that a server keeps as text, such as `bmaps`. */
  text(name: string): Promise<string>;
  /** Any file, if it has no more than so many bytes. */
  get(path: string, maximum: number): Promise<Uint8Array<ArrayBuffer>>;
}
