import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32 } from "node:zlib";

import { EXTENSION_PACKAGE_FILE_NAME } from "./native-file-upload";

/** Writes an unsigned ZIP with uncompressed entries, all inside one folder. */
export async function writeExtensionPackage(files: Readonly<Record<string, string>>): Promise<string> {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [file, text] of Object.entries(files)) {
    const name = Buffer.from(`fixture/${file}`);
    const data = Buffer.from(text);
    // Shared by the local and central headers: version, flags, method, time, date, CRC, sizes, name length.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(20, 4);
    common.copy(directory, 6);
    directory.writeUInt32LE(offset, 42);
    const entry = Buffer.concat([Buffer.from("PK\x03\x04"), common, name, data]);
    local.push(entry);
    central.push(directory, name);
    offset += entry.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(local.length, 8);
  end.writeUInt16LE(local.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  const path = join(process.env.RION_STUDIO_E2E_ARTIFACT_DIR!, EXTENSION_PACKAGE_FILE_NAME);
  await writeFile(path, Buffer.concat([...local, directory, end]));
  return path;
}
