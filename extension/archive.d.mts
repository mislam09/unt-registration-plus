export type File = { name: string; data: Buffer }
export function readFiles(directory: string): Promise<File[]>
export function localAddresses(files: File[]): string[]
export function zip(files: File[]): Buffer
