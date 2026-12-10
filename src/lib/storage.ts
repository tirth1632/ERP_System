import path from "path";
import fs from "fs/promises";

export interface StoredFile {
  key: string;
  url: string;
  size: number;
}

export interface StorageProvider {
  save(folder: string, fileName: string, buffer: Buffer): Promise<StoredFile>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

class LocalStorageProvider implements StorageProvider {
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(rootDir || process.env.UPLOAD_DIR || "./uploads");
  }

  private resolveSafe(key: string): string {
    const cleanKey = key.replace(/^\/+/, "");
    const targetPath = path.resolve(this.rootDir, cleanKey);
    if (!targetPath.startsWith(this.rootDir + path.sep)) {
      throw new Error("Invalid storage path");
    }
    return targetPath;
  }

  async save(folder: string, fileName: string, buffer: Buffer): Promise<StoredFile> {
    const safeFolder = folder.replace(/[^a-zA-Z0-9/_-]/g, "");
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const key = path.posix.join(safeFolder, safeName);
    const fullPath = this.resolveSafe(key);

    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, buffer);

    return {
      key,
      url: `/api/files/${key}`,
      size: buffer.byteLength,
    };
  }

  async read(key: string): Promise<Buffer> {
    const fullPath = this.resolveSafe(key);
    return fs.readFile(fullPath);
  }

  async remove(key: string): Promise<void> {
    const fullPath = this.resolveSafe(key);
    await fs.unlink(fullPath).catch(() => undefined);
  }
}

let cachedProvider: StorageProvider | null = null;

export function getStorageProvider(): StorageProvider {
  if (!cachedProvider) {
    // Future: switch on process.env.STORAGE_DRIVER === "s3"
    cachedProvider = new LocalStorageProvider();
  }
  return cachedProvider;
}
