import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

export const MODEL_REVISION = '5c38ec7c405ec4b44b94cc5a9bb96e735b38267a'
export const MODEL_DIRECTORY = join(import.meta.dirname, '../models')

const source = `https://huggingface.co/BAAI/bge-small-en-v1.5/resolve/${MODEL_REVISION}`

const MODEL_FILES = [
  {
    name: 'model.onnx',
    url: `${source}/onnx/model.onnx`,
    sha256: '828e1496d7fabb79cfa4dcd84fa38625c0d3d21da474a00f08db0f559940cf35',
  },
  {
    name: 'tokenizer.json',
    url: `${source}/tokenizer.json`,
    sha256: 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66',
  },
]

/** Makes sure that every file is there and right. Uses the network only for a file that is missing or wrong. */
export async function ensureModelFiles(directory = MODEL_DIRECTORY, files = MODEL_FILES) {
  await mkdir(directory, { recursive: true })
  for (const file of files) {
    const path = join(directory, file.name)
    if ((await sha256(path)) !== file.sha256) await download(file, path)
  }
}

async function sha256(path: string) {
  const hash = createHash('sha256')
  try {
    await pipeline(createReadStream(path), hash)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  return hash.digest('hex')
}

async function download(file: (typeof MODEL_FILES)[number], path: string) {
  // Each process writes its own file and renames it when it is right, so nobody can see half a file.
  // shortcut: a killed process leaves its .part file, clean these up if that happens outside a Docker build.
  const part = `${path}.${randomUUID()}.part`
  console.log(`Downloading ${file.name} from Hugging Face (once)`)
  try {
    const response = await fetch(file.url)
    if (!response.ok || !response.body) throw new Error(`The server answered ${response.status}`)
    await pipeline(response.body, createWriteStream(part))
    const found = await sha256(part)
    if (found !== file.sha256) throw new Error(`Wrong checksum: expected ${file.sha256}, found ${found}`)
    await rename(part, path)
  } catch (error) {
    throw new Error(`Could not download ${file.name} from ${file.url}`, { cause: error })
  } finally {
    await rm(part, { force: true })
  }
}

if (import.meta.main) await ensureModelFiles()
