import type { DocumentSummary } from '../../server/src/schema.ts'
import { add, api, choose, expect, sheet, test, button } from './app.ts'

test('each refused file says why, and nothing of it is stored', async ({ page }) => {
  await add(page, 'Kiln', 'The kiln is hot.')
  await page.goto('/')
  const refused: [name: string, text: string | Buffer, reason: string][] = [
    ['photo.png', 'x', 'Only .md and .txt files can be added.'],
    ['big.md', 'a'.repeat(200_001), 'This file has 201 KB. The limit is 200 KB. Split it into smaller files.'],
    ['empty.md', '', 'This file has no text.'],
    ['latin.txt', Buffer.from('caf\xe9', 'latin1'), 'This is not a text in UTF-8. Save it as UTF-8, then add it again.'],
    ['nul.txt', 'a\0b', 'This is not a text file.'],
    ['report.md', '%PDF-1.7 text', 'This is a PDF. Save it as Markdown or plain text, then add it again.'],
    ['.md', 'A text without a name', 'This file needs a name. Rename it, then add it again.'],
    ['sections.md', '# A\n\n'.repeat(1001), 'This document has 1001 short sections, and the limit is 1000. Split it into smaller documents.'],
    ['copy.txt', 'The kiln is hot.', 'You already have this text. Open “Kiln”'],
  ]
  // One good file at the end: the others do not stop it.
  await choose(page, ...refused.map(([name, text]) => ({ name, text })), { name: 'good.md', text: 'A good text.' })
  await expect(page.getByRole('status')).toHaveText('1 of 10 files added.')
  await expect(page.getByRole('list', { name: 'Added files' }).getByRole('listitem'))
    .toHaveText([...refused.map(([name, , reason]) => `${name}Not added${reason}`), 'good.mdAdded'])
  const { documents } = await api<{ documents: DocumentSummary[] }>(page, 'GET', '/documents')
  expect(documents.map(({ title }) => title)).toEqual(['Kiln', 'good'])

  await button(page, 'Open “Kiln”').click()
  await expect(sheet(page).getByText('The kiln is hot.')).toBeVisible()
})

test('a full library refuses the next file', async ({ page }) => {
  for (let i = 0; i < 100; i++) await add(page, `Note ${i}`, `Text ${i}`)
  await page.goto('/')
  await choose(page, { name: 'more.md', text: 'One more' })
  await expect(page.getByText('You have 100 documents, and that is the limit. Remove one first.')).toBeVisible()
})
