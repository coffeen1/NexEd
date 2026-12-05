import { get, list, put } from "@vercel/blob";
import type { DocStore } from "./doc-store";

/**
 * The memory folder kept in a private Vercel Blob store, for hosted
 * deployments where the local disk doesn't survive between requests.
 *
 * Auth comes from the environment: on Vercel, connecting the store to the
 * project provides BLOB_STORE_ID plus an OIDC token; elsewhere set
 * BLOB_READ_WRITE_TOKEN. Reads skip the CDN cache (`useCache: false`)
 * because the engine reads back what it just wrote, and a cached copy can
 * be up to 60 seconds old.
 */
export class BlobDocStore implements DocStore {
  constructor(private readonly prefix = "nexed/") {}

  private path(key: string) {
    return this.prefix + key;
  }

  async read(key: string): Promise<string | null> {
    const res = await get(this.path(key), { access: "private", useCache: false });
    if (!res || res.statusCode !== 200) return null;
    return new Response(res.stream).text();
  }

  async write(key: string, text: string) {
    await put(this.path(key), text, {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: key.endsWith(".md") ? "text/markdown; charset=utf-8" : "application/json; charset=utf-8",
    });
  }

  async list(dir: string): Promise<string[]> {
    const prefix = this.path(dir.endsWith("/") ? dir : `${dir}/`);
    const names = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, mode: "folded", cursor });
      for (const f of page.folders) names.add(f.slice(prefix.length).replace(/\/$/, ""));
      for (const b of page.blobs) names.add(b.pathname.slice(prefix.length));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    names.delete("");
    return [...names];
  }
}

/** Is a Vercel Blob store configured for this deployment? */
export const hasBlobStore = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
