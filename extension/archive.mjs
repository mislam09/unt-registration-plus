import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { crc32 } from 'node:zlib'

/** Every file below `directory`, in one order on every machine. */
export async function readFiles(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  const names = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
  return Promise.all(names.map(async (name) => ({ name, data: await readFile(join(directory, name)) })))
}

/** Names of the files that hold an address of the machine they were built on. */
export function localAddresses(files) {
  return files
    .filter(({ data }) => /localhost|127\.0\.0\.\d|0\.0\.0\.0|\[::1\]/i.test(data.toString('latin1')))
    .map(({ name }) => name)
}

/**
 * A zip that depends only on the names, contents and order of the files. Entries are dated 1980, the
 * first year the format has. They are stored uncompressed, because compressors differ between Node
 * releases and processors.
 */
export function zip(files) {
  const entries = [],
    directory = []
  let offset = 0
  for (const { name, data } of files) {
    const path = Buffer.from(name)
    // The fields that both headers of an entry share, from the version a reader needs onwards.
    const shared = Buffer.alloc(26)
    shared.writeUInt16LE(20, 0)
    shared.writeUInt16LE(0x0800, 2) // Names are UTF-8.
    shared.writeUInt16LE(0x0021, 8) // January 1, 1980
    shared.writeUInt32LE(crc32(data), 10)
    shared.writeUInt32LE(data.length, 14)
    shared.writeUInt32LE(data.length, 18)
    shared.writeUInt16LE(path.length, 22)
    const listed = Buffer.alloc(14)
    listed.writeUInt32LE((0o100644 << 16) >>> 0, 6)
    listed.writeUInt32LE(offset, 10)
    const entry = [Buffer.from('PK\x03\x04'), shared, path, data]
    directory.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), shared, listed, path)
    entries.push(...entry)
    offset += entry.reduce((size, part) => size + part.length, 0)
  }
  const size = directory.reduce((total, part) => total + part.length, 0)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06')
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...entries, ...directory, end])
}
