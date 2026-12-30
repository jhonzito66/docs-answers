import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import type { DocumentSummary } from '../../server/src/schema.ts'
import { add, api, ask, button, choose, expect, failed, field, heading, mark, says, sheet, tabTo, test } from './app.ts'

const kiln = `# Kiln guide

## Cleaning

Clean the kiln floor with a **soft brush**.

> Note: the kiln is \`hot\`.

| Part | Time |
|---|---|
| Door | 5 minutes |

\`\`\`js
const kiln = 'closed' // A comment
\`\`\`
`
const question = 'How do I clean the kiln floor?'

test('the main flow works with the keyboard only', async ({ page, server }) => {
  await add(page, 'Glaze', 'Stir the glaze.')
  server.reply = (passages) => says(passages, ['Use a brush. ', 'Clean the kiln floor'], ['It is hot.', 'the kiln is'])
  await page.goto('/')

  await expect(button(page, 'Add documents')).toBeEnabled()
  await tabTo(page, button(page, 'Add documents'))
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')])
  await chooser.setFiles({ name: 'Kiln.md', mimeType: 'text/markdown', buffer: Buffer.from(kiln) })
  await expect(button(page, 'Remove Kiln')).toBeVisible()

  await tabTo(page, field(page))
  await page.keyboard.type(question)
  await page.keyboard.press('Enter')
  await expect(heading(page, 'Answer')).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Answer ready. 2 statements, 0 without a source.')
  await expect(field(page)).toBeFocused() // A result does not move the focus.

  const source = button(page, /^Source 2 Kiln/)
  await tabTo(page, source)
  await expect(mark(page)).toHaveText('the kiln is') // The focus alone shows it.
  await page.keyboard.press('Enter')
  await expect(sheet(page).getByRole('region', { name: /Quote: the kiln is$/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(source).toBeFocused()

  await tabTo(page, button(page, 'All documents'))
  await page.keyboard.press('Enter')
  await expect(heading(page, 'Your documents')).toBeFocused()
  await tabTo(page, button(page, 'Remove Kiln'))
  await page.keyboard.press('Enter')
  await expect(button(page, 'Keep it')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(button(page, 'Remove document')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button(page, 'Remove Kiln')).toHaveCount(0)
  await expect(button(page, /^Glaze/)).toBeFocused()
})

/** Soft: one run lists the findings of every state. */
async function scan(page: Page, state: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect.soft(violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(' ')).join(', ')}`), state).toEqual([])
}

for (const colorScheme of ['light', 'dark'] as const) {
  for (const width of [1440, 390]) {
    test.describe(`axe, ${colorScheme}, ${width} px`, () => {
      test.use({ colorScheme, viewport: { width, height: 900 } })

      test('with answers', async ({ page, server }) => {
        await page.goto('/')
        await expect(heading(page, 'No documents yet')).toBeVisible()
        await scan(page, 'no documents')
        await choose(page, { name: 'Kiln.md', text: kiln }, { name: 'photo.png', text: 'x' })
        await expect(page.getByRole('status')).toHaveText('1 of 2 files added.')
        await button(page, 'Remove Kiln').click()
        await scan(page, 'library, a refused file, and the question before a removal')
        await button(page, 'Keep it').click()

        server.reply = () => failed
        await ask(page, question)
        await expect(heading(page, 'Claude gave no answer')).toBeVisible()
        await scan(page, 'failed')
        server.reply = (passages) => says(passages, ['NOT_IN_PASSAGES'])
        await button(page, 'Ask again').click()
        await expect(heading(page, 'I don’t know')).toBeVisible()
        await scan(page, 'not found')
        server.reply = (passages) => says(passages, ['Use a brush. ', 'Clean the kiln floor with a **soft brush**.'], ['Kilns are old.'])
        await ask(page, question)
        await expect(heading(page, 'Answer')).toBeVisible()
        await scan(page, 'answered')
        await page.getByRole('main').getByRole('listitem').first().getByRole('button').click()
        await expect(mark(page).first()).toBeInViewport()
        await scan(page, 'a quote in its document')

        const { documents: [document] } = await api<{ documents: DocumentSummary[] }>(page, 'GET', '/documents')
        server.reply = async (passages) => {
          await api(page, 'PUT', `/documents/${document!.id}`, { version: document!.version, title: 'Kiln', format: 'markdown', text: `${kiln}\nNew.\n` })
          return says(passages, ['Use a brush.', 'Clean the kiln floor'])
        }
        await page.keyboard.press('Escape')
        await ask(page, question)
        await expect(heading(page, 'The documents changed. Ask again.')).toBeVisible()
        await page.getByRole('main').getByRole('listitem').first().getByRole('button').click()
        await expect(heading(page, 'This document changed after the search')).toBeInViewport()
        await scan(page, 'a changed document')
      })

      test.describe('without a key', () => {
        test.use({ mode: 'passages' })

        test('with passages', async ({ page, server }) => {
          await server.addExamples()
          await page.goto('/')
          await expect(heading(page, 'Try one of these')).toBeVisible()
          await scan(page, 'first screen')
          await ask(page, 'What does reply.hijack() do?')
          await expect(heading(page, 'Best passages')).toBeVisible()
          await scan(page, 'passages')
          await page.getByRole('main').getByRole('listitem').first().getByRole('button').click()
          await expect(sheet(page).getByRole('region')).toBeFocused()
          await scan(page, 'a passage in its document')
        })
      })
    })
  }
}
