/**
 * Article body blocks and the section's sample copy.
 *
 * A page passes its own `blocks` array: paragraphs, headings, numbered lists,
 * pull quotes and code, in reading order. The section lays them out in one
 * narrow column with the spacing of the design.
 */
export type Block =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'quote'; text: string }
  /** A code sample. `lang` is the language tag used for colouring. */
  | { type: 'code'; code: string; lang: string };

/** Sample article used when no `blocks` are passed. */
export const sampleBlocks: Block[] = [
  {
    type: 'paragraph',
    text: 'Good marketing runs on steady routines. This short sample shows how the article column handles an intro, a heading, a numbered list and a pull quote.',
  },
  { type: 'heading', text: 'What to automate first:' },
  {
    type: 'list',
    items: [
      'Welcome emails: greet every new sign-up within minutes and point them to the next step.',
      'Lead follow-ups: remind sales when a lead opens a pricing email twice in one week.',
      'Weekly reports: send the numbers to your team every Monday without exporting a sheet.',
    ],
  },
  {
    type: 'quote',
    text: 'Automate the routine, keep the judgement. The best flows free people to think about the next campaign.',
  },
  {
    type: 'paragraph',
    text: 'Start with one flow, measure it for a month and grow from there.',
  },
];
