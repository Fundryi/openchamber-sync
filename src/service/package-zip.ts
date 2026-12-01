import { promises as fs } from 'node:fs';
import path from 'node:path';

export const PACKAGE_FILES: readonly string[] = ['package.json', 'icon.svg', 'LICENSE', 'README.md', 'panel/index.html', 'panel/main.js', 'service/main.js'];
const REQUIRED: readonly string[] = ['package.json', 'service/main.js', 'panel/index.html', 'panel/main.js'];

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export const crc32 = (data: Uint8Array): number => {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

export const storedZip = (files: readonly { name: string; data: Buffer }[]): Buffer => {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
};

const plainEntry = async (file: string, kind: 'file' | 'folder'): Promise<boolean> => {
  let stat;
  try {
    stat = await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  if (stat.isSymbolicLink() || (kind === 'file' ? !stat.isFile() : !stat.isDirectory())) throw new Error(`${path.basename(file)} in the installed package is not a plain ${kind}`);
  return true;
};

export const packageZip = async (root: string): Promise<Buffer> => {
  const files: { name: string; data: Buffer }[] = [];
  for (const name of PACKAGE_FILES) {
    const parts = name.split('/');
    let present = true;
    for (let depth = 1; depth < parts.length && present; depth += 1) present = await plainEntry(path.join(root, ...parts.slice(0, depth)), 'folder');
    const file = path.join(root, ...parts);
    if (present) present = await plainEntry(file, 'file');
    if (!present) {
      if (REQUIRED.includes(name)) throw new Error(`the installed package has no ${name}`);
      continue;
    }
    files.push({ name, data: await fs.readFile(file) });
  }
  return storedZip(files);
};
