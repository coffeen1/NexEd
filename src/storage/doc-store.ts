import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * The smallest thing a learner "memory folder" needs: read, write and list
 * text files by a relative path like "learners/local/courses/c1/course.json".
 * FolderStorage builds the whole Storage port on top of this, so the same
 * folder layout works on a local disk (self-hosted) and in Vercel Blob
 * (hosted prototype), and a learner's data can be copied between them as-is.
 */
export interface DocStore {
  /** The file's text, or null if it doesn't exist. */
  read(key: string): Promise<string | null>;
  write(key: string, text: string, opts?: { secret?: boolean }): Promise<void>;
  /** Names (not paths) of the files and folders directly inside `dir`. */
  list(dir: string): Promise<string[]>;
}

/** Plain files on disk. Writes go via a temp file + rename so a crash never leaves half a file. */
export class FsDocStore implements DocStore {
  constructor(private readonly root: string) {}

  private full(key: string) {
    return path.join(this.root, ...key.split("/"));
  }

  async read(key: string): Promise<string | null> {
    try {
      return await fs.readFile(this.full(key), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }

  async write(key: string, text: string, opts?: { secret?: boolean }) {
    const file = this.full(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    // 0600 for files that hold tokens.
    await fs.writeFile(tmp, text, opts?.secret ? { encoding: "utf8", mode: 0o600 } : "utf8");
    await fs.rename(tmp, file);
  }

  async list(dir: string): Promise<string[]> {
    try {
      return (await fs.readdir(this.full(dir))).filter((n) => !n.endsWith(".tmp"));
    } catch {
      return [];
    }
  }
}

/** In-memory DocStore, for tests. */
export class MemoryDocStore implements DocStore {
  readonly files = new Map<string, string>();
  async read(key: string) {
    return this.files.get(key) ?? null;
  }
  async write(key: string, text: string) {
    this.files.set(key, text);
  }
  async list(dir: string) {
    const prefix = dir.endsWith("/") ? dir : `${dir}/`;
    const names = new Set<string>();
    for (const k of this.files.keys()) if (k.startsWith(prefix)) names.add(k.slice(prefix.length).split("/")[0]);
    return [...names];
  }
}
