import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Tokenizer } from '@huggingface/tokenizers'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import { ensureModelFiles, MODEL_DIRECTORY } from './model-files.ts'

const DIMENSIONS = 384
const MAX_TOKENS = 512
const BATCH_SIZE = 4 // Larger batches were not faster on a CPU and needed much more memory.

// From the model card: questions get this prefix, passages get none.
const QUESTION_PREFIX = 'Represent this sentence for searching relevant passages: '

/** Turns text into vectors of 384 numbers and length 1. Database tests use a small fake of this type. */
export type Embedder = {
  /** One vector per text, in the same order. Text after 512 tokens is ignored. */
  embedPassages(texts: string[]): Promise<number[][]>
  embedQuestion(question: string): Promise<number[]>
}

export async function createEmbedder(): Promise<Embedder> {
  // ONNX Runtime sends usage data to Microsoft unless this is set before the first session.
  process.env.ORT_DISABLE_TELEMETRY = '1'
  await ensureModelFiles()
  const tokenizer = new Tokenizer(JSON.parse(await readFile(join(MODEL_DIRECTORY, 'tokenizer.json'), 'utf8')), {})
  const session = await InferenceSession.create(join(MODEL_DIRECTORY, 'model.onnx'))

  async function embedBatch(texts: string[]) {
    const encoded = texts.map((text) => tokenizer.encode(text, { truncation: true, max_length: MAX_TOKENS }).ids)
    const width = Math.max(...encoded.map((ids) => ids.length))
    const shape = [texts.length, width]
    const inputIds = new BigInt64Array(texts.length * width) // 0 is the id of [PAD]
    const attentionMask = new BigInt64Array(texts.length * width)
    encoded.forEach((ids, row) => {
      inputIds.set(ids.map(BigInt), row * width)
      attentionMask.fill(1n, row * width, row * width + ids.length)
    })
    // In spite of the await, this blocks the process until the batch is done. Other requests run between batches.
    const output = await session.run({
      input_ids: new Tensor('int64', inputIds, shape),
      attention_mask: new Tensor('int64', attentionMask, shape),
      token_type_ids: new Tensor('int64', new BigInt64Array(texts.length * width), shape),
    })
    const states = output.last_hidden_state!.data as Float32Array
    return texts.map((_, row) => {
      // The first token of each text, [CLS], stands for the whole text.
      const start = row * width * DIMENSIONS
      const vector = Array.from(states.subarray(start, start + DIMENSIONS))
      const length = Math.hypot(...vector)
      return vector.map((value) => value / length)
    })
  }

  return {
    async embedPassages(texts) {
      const vectors: number[][] = []
      for (let start = 0; start < texts.length; start += BATCH_SIZE) {
        vectors.push(...(await embedBatch(texts.slice(start, start + BATCH_SIZE))))
      }
      return vectors
    },
    async embedQuestion(question) {
      const [vector] = await embedBatch([QUESTION_PREFIX + question])
      return vector!
    },
  }
}
