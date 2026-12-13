/**
 * The part of ssh2's API the SFTP backup target uses.
 *
 * @types/ssh2 depends on @types/node 18, which npm would nest under it as a
 * second copy of Node's typings next to the app's own, so the few calls used
 * are declared here instead.
 */
declare module "ssh2" {
  import type { EventEmitter } from "node:events";
  import type { Readable, Writable } from "node:stream";

  export interface ConnectConfig {
    host: string;
    port: number;
    username: string;
    password?: string;
    privateKey?: string;
    passphrase?: string;
    readyTimeout?: number;
    keepaliveInterval?: number;
    keepaliveCountMax?: number;
    /** Called with the raw host key blob during key exchange. */
    hostVerifier?: (key: Buffer) => boolean;
  }

  export interface Stats {
    mode: number;
    size: number;
    mtime: number;
    isFile(): boolean;
    isDirectory(): boolean;
  }

  export interface FileEntry {
    filename: string;
    longname: string;
    attrs: Stats;
  }

  export type SftpCallback<T = void> = (
    err: (Error & { code?: number }) | null | undefined,
    value: T,
  ) => void;

  export interface SFTPWrapper {
    readdir(path: string, cb: SftpCallback<FileEntry[]>): void;
    stat(path: string, cb: SftpCallback<Stats>): void;
    mkdir(path: string, cb: SftpCallback): void;
    rename(from: string, to: string, cb: SftpCallback): void;
    unlink(path: string, cb: SftpCallback): void;
    createReadStream(path: string): Readable;
    createWriteStream(path: string): Writable;
  }

  export class Client extends EventEmitter {
    connect(config: ConnectConfig): this;
    sftp(cb: (err: Error | undefined, sftp: SFTPWrapper) => void): this;
    end(): this;
    destroy(): this;
  }
}
