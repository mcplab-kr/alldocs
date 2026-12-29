import { expect, it } from 'vitest';
import { decodeText, encodeText, sameAgain } from './text';
const u8 = (s: string) => new TextEncoder().encode(s);
it('깨진 글자 몇 개 섞인 UTF-8 은 UTF-8 로 읽고 덮어쓰기는 막는다', () => {
  const b = new Uint8Array([...u8('안녕하세요 반갑습니다 오늘은 월요일이에요'), 0xff, ...u8('끝')]); const d = decodeText(b);
  expect(d.enc).toBe('utf-8'); expect(d.text).toContain('반갑습니다'); expect(sameAgain(b, d)).toBe(false);
});
it('멀쩡한 파일은 다시 적어도 똑같다', () => {
  const kr = encodeText('옛 한글 파일\r\n둘째 줄', { enc: 'euc-kr' });
  for (const b of [u8('한글 abc\n'), u8('\uFEFF표식\r\n둘\n섞임'), kr, encodeText('유니코드 😀', { enc: 'utf-16le' }), encodeText('가나', { enc: 'utf-16be' }), new Uint8Array()]) { const d = decodeText(b); expect(sameAgain(b, d)).toBe(true); }
  expect(decodeText(kr)).toMatchObject({ enc: 'euc-kr', text: '옛 한글 파일\r\n둘째 줄' });
});
it('옛 한글 파일에 깨진 글자가 있으면 막는다', () => { const kr = encodeText('가나다라마바사', { enc: 'euc-kr' }); const b = new Uint8Array([...kr, 0xff, 0x0a]); expect(sameAgain(b, decodeText(b))).toBe(false); });
