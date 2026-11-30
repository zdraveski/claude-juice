// What the page says and draws about the chosen settings, kept apart from the DOM so Node can test it.
import { render } from '../plugin/src/render/index.js';
import { NEUTRAL } from '../plugin/src/render/palette.js';
import { ansiToHtml } from '../plugin/src/render/html.js';
import { previewOf, termOf, terminalOf, sampleOf } from './state.js';

// The status line as a screen reader should hear it (moved from app.js; that copy stays until step 9).
// The glyph bars read as noise, so only the words stay. The warning marks are drawn with signs the last step would
// strip: each is said as the ! or !! it stands for, and a fine one says nothing. The model's own diamond goes first,
// so it is not read as an amber battery's.
export function spoken(s, view) {
  const { text } = previewOf(s, view);
  return text
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(`◆ ${view.model}`, view.model)
    .replace(/\(-_-;\)|◆/g, '!')
    .replace(/\(@_@\)|▲/g, '!!')
    .replace(/\(\^_\^\)|[○▊▎]/g, '')
    .replace(/\s+│\s+/g, ', ')
    .replace(/[^\p{L}\p{N}%!:.,$\-+\/~ \n]/gu, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').replace(/ ,/g, ',').trim())
    .join('. ');
}

// The line drawn in HTML, at cols columns, in the terminal colours the settings and the view choose.
export const lineHtml = (s, view, cols) => ansiToHtml(render(sampleOf(view), s, terminalOf(s, view, cols)).text, NEUTRAL[termOf(s, view)].fg);
