import { expect, it } from 'vitest';
import { decodeText, encodeText } from '../ad/text';
import { parseDelimitedText, serializeCsv } from './spreadsheet';
import { parseTextDocument, serializeTextDocument } from './text';
const same = (a: Uint8Array, b: Uint8Array) => expect([...a]).toEqual([...b]);
const cp = encodeText('가나 漢字 ①\r\nabc\r\n', { enc: 'euc-kr' });
it('옛 한글 글자 방식과 줄바꿈을 그대로 되적는다', () => {
  expect(cp[0]).toBe(0xb0); expect(cp[1]).toBe(0xa1); expect(decodeText(cp).text).toBe('가나 漢字 ①\r\nabc\r\n');
  const m = parseTextDocument('a.txt', cp, 'txt' as never); same(serializeTextDocument(m), cp); same(serializeTextDocument({ ...m, content: m.content.replace(/\r/g, '') }), cp);
  expect(decodeText(serializeTextDocument({ ...m, content: '가😀' }))).toMatchObject({ text: '가😀', bom: true, enc: 'utf-8' });
  for (const enc of ['utf-16le', 'utf-16be'] as const) { const b = encodeText('가a\r\n', { enc }); expect(decodeText(b)).toMatchObject({ enc, crlf: true }); same(encodeText(decodeText(b).text.replace('\uFEFF', ''), decodeText(b)), b); }
});
it('CSV 는 고친 칸 말고 한 글자도 안 바꾼다', () => {
  for (const s of ['"a","b"\r\n"1","가, 나"\r\n', 'a,b,,\n1,"x,y",,\n', '\uFEFFa,b\r\n1,2', '"a","b ""c"""\n"",""\n"1","2"\n']) { const b = new TextEncoder().encode(s); same(serializeCsv(parseDelimitedText(b)), b); }
});
