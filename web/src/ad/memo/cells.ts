import { t as tx } from '../../i18n';
import { all, attr, clean, kid, Pkg } from './pkg';
import { guid, short, type Change, type Memo, type Notes } from './types';

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'; const T = 'http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments'; const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const main = 'xl/workbook.xml';
const rowCol = (ref: string) => { const m = /^\$?([A-Z]+)\$?(\d+)/i.exec(ref)!; return [Number(m[2]) - 1, Array.from(m[1].toUpperCase()).reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1]; };
/** 새 꼴 메모를 모르는 엑셀이 대신 보는 글 */
const fallback = (l: string[]) => `[스레드 댓글]\n\n사용 중인 버전의 Excel에서 이 스레드 댓글을 읽을 수 있지만 파일을 이후 버전의 Excel에서 열면 편집 내용이 모두 제거됩니다. 자세한 정보: https://go.microsoft.com/fwlink/?linkid=870924.\n\n댓글:\n    ${l[0]}${l.slice(1).map((t) => `\n답글:\n    ${t}`).join('')}`;

/** 엑셀 메모. spot 대신 key 로 { tab: 시트 이름, ref: 'B3' } 를 받는다. */
export async function cellNotes(bytes: Uint8Array): Promise<Notes> {
  const z = await Pkg.open(bytes); const wb = await z.xml(main); const rels = await z.rels(main); const list: Memo[] = []; const names = new Map<string, string>();
  const sheets = all(wb, 'sheet').filter((s) => s.parentElement?.localName === 'sheets').map((s) => ({ name: attr(s, 'name') ?? '', path: rels.find((r) => r.id === ([...s.attributes].find((a) => a.localName === 'id' && a.name.includes(':'))?.value ?? ''))?.path ?? '' }));
  const person = rels.find((r) => r.type.endsWith('/person')); if (person && z.has(person.path)) for (const p of all(await z.xml(person.path), 'person')) names.set(attr(p, 'id')!, attr(p, 'displayName') || '');
  const info = await Promise.all(sheets.map(async (s) => { const r = s.path && z.has(s.path) ? await z.rels(s.path) : []; const f = (e: string) => r.find((k) => k.type.endsWith(e) && z.has(k.path))?.path; return { ...s, old: f('/comments'), thread: f('/threadedComment'), vml: f('/vmlDrawing') }; }));
  const textOf = (c: Element) => { const t = kid(c, 'text'); return t ? all(t, 't').filter((k) => k.parentElement?.localName !== 'rPh').map((k) => k.textContent).join('').replace(/\r\n?/g, '\n') : ''; };
  const node = new Map<string, Element>();
  for (let i = 0; i < info.length; i++) {
    const s = info[i]; const put = (m: Omit<Memo, 'cell' | 'tab' | 'on' | 'p'>, ref: string, n: Element) => { node.set(m.id, n); list.push({ ...m, on: '', p: i, tab: s.name, cell: ref }); };
    if (s.thread) for (const c of all(await z.xml(s.thread), 'threadedComment')) { const d = attr(c, 'dT'); put({ id: attr(c, 'id')!, parent: attr(c, 'parentId'), who: names.get(attr(c, 'personId') ?? '') || tx('이름 없음', 'No name'), at: d ? new Date(/Z$/.test(d) ? d : `${d}Z`).getTime() || 0 : 0, text: (kid(c, 'text')?.textContent ?? '').trim() }, attr(c, 'ref')!, c); }
    if (s.old) { const d = await z.xml(s.old); const who = all(d, 'author').map((a) => a.textContent ?? ''); for (const c of all(d, 'comment')) { const w = who[Number(attr(c, 'authorId'))] ?? ''; if (w.startsWith('tc=')) continue; const ref = attr(c, 'ref')!; let t = textOf(c); if (w && t.startsWith(`${w}:`)) t = t.slice(w.length + 1); put({ id: `${i}!${ref}`, who: w || tx('이름 없음', 'No name'), at: 0, text: t.trim(), alone: true }, ref, c); } }
  }
  const setText = (c: Element, text: string) => { const d = c.ownerDocument!; const t = d.createElementNS(c.namespaceURI, c.prefix ? `${c.prefix}:text` : 'text'); const v = d.createElementNS(c.namespaceURI, c.prefix ? `${c.prefix}:t` : 't'); v.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); v.textContent = text; t.append(v); const old = kid(c, 'text'); if (old) old.replaceWith(t); else c.append(t); };
  /** 남이 만든 그림틀은 이름표를 다른 글자로 쓰기도 해 도형마다 스스로 밝힌다 */
  const VNS = 'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"';
  const shape = (ref: string, n: number) => { const [r, c] = rowCol(ref); return `<v:shape ${VNS} id="_x0000_s${n}" type="#_x0000_t202" style="position:absolute;margin-left:80pt;margin-top:5pt;width:160pt;height:80pt;z-index:1;visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${c + 1}, 15, ${Math.max(0, r - 1)}, 10, ${c + 4}, 15, ${Math.max(0, r - 1) + 5}, 4</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${r}</x:Row><x:Column>${c}</x:Column></x:ClientData></v:shape>`; };
  async function fresh(i: number) {
    // 메모 그림틀(vml)과 글 목록을 처음 만든다
    const s = info[i]; if (!s.path) throw Error(tx('이 시트에는 메모를 달 수 없어요', 'You can\'t add comments to this sheet'));
    if (!s.old) { const p = z.free((n) => `xl/comments${n}.xml`); z.make(p, `<comments xmlns="${S}"><authors/><commentList/></comments>`); await z.type(p, 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml'); await z.link(s.path, `${R}/comments`, p); s.old = p; }
    if (!s.vml) {
      const p = z.free((n) => `xl/drawings/vmlDrawing${n}.vml`); await z.ext('vml', 'application/vnd.openxmlformats-officedocument.vmlDrawing'); const id = await z.link(s.path, `${R}/vmlDrawing`, p);
      z.write(p, `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${i + 1}"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype></xml>`); s.vml = p;
      const x = await z.text(s.path); const end = x.search(/<\/(?:\w+:)?worksheet\s*>\s*$/); const from = Math.max(x.lastIndexOf('</sheetData>'), x.lastIndexOf(':sheetData>'), x.search(/<(?:\w+:)?sheetData\s*\/>/)); if (end < 0 || from < 0) throw Error(tx('이 시트에는 메모를 달 수 없어요', 'You can\'t add comments to this sheet'));
      const pre = /<\/(\w+:)?worksheet\s*>\s*$/.exec(x)![1] ?? ''; const next = x.slice(from, end).search(/<(?:\w+:)?(?:legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst|AlternateContent)\b/); const at = next < 0 ? end : from + next; if (new RegExp(`<${pre}legacyDrawing\\b`).test(x.slice(from, end))) throw Error(tx('이 시트에는 메모를 달 수 없어요', 'You can\'t add comments to this sheet'));
      z.write(s.path, `${x.slice(0, at)}<${pre}legacyDrawing xmlns:r="${R}" r:id="${id}"/>${x.slice(at)}`);
    }
    return s as typeof s & { old: string; vml: string };
  }
  async function noShape(i: number, ref: string) { const s = info[i]; if (!s.vml) return; const [r, c] = rowCol(ref); const v = await z.text(s.vml); z.write(s.vml, v.replace(/<v:shape\s[\s\S]*?<\/v:shape>/g, (m) => (new RegExp(`<x:Row>\\s*${r}\\s*</x:Row>`).test(m) && new RegExp(`<x:Column>\\s*${c}\\s*</x:Column>`).test(m) ? '' : m))); }
  async function me(who: string) {
    let p = person?.path; if (!p || !z.has(p)) { p = 'xl/persons/person.xml'; z.make(p, `<personList xmlns="${T}"/>`); await z.type(p, 'application/vnd.ms-excel.person+xml'); await z.link(main, 'http://schemas.microsoft.com/office/2017/10/relationships/person', p); }
    const d = await z.xml(p); const old = all(d, 'person').find((k) => attr(k, 'displayName') === who); if (old) return attr(old, 'id')!; const e = d.createElementNS(T, 'person'); const id = guid(); for (const [k, v] of [['displayName', who], ['id', id], ['userId', who], ['providerId', 'None']]) e.setAttribute(k, v); d.documentElement.append(e); z.touch(p); return id;
  }
  /** 새 꼴을 고친 뒤 옛 엑셀용 글도 맞춘다 */
  async function sync(i: number, top: string) { const s = info[i]; if (!s.old || !s.thread) return; const d = await z.xml(s.old); const a = all(d, 'author').findIndex((k) => k.textContent === `tc=${top}`); const c = all(d, 'comment').find((k) => Number(attr(k, 'authorId')) === a); if (a < 0 || !c) return; const l = all(await z.xml(s.thread), 'threadedComment').filter((k) => attr(k, 'id') === top || attr(k, 'parentId') === top).map((k) => kid(k, 'text')?.textContent ?? ''); if (l.length) setText(c, fallback(l)); else c.remove(); z.touch(s.old); }

  return {
    list,
    spot: async () => { throw Error(tx('칸을 먼저 눌러 주세요', 'Tap a cell first')); },
    async apply(c: Change) {
      if (wb.documentElement.namespaceURI !== S) throw Error(tx('이 엑셀 문서는 드문 꼴이라 메모를 저장할 수 없어요', 'This Excel file has an unusual structure, so comments can\'t be saved'));
      if (c.op === 'add') {
        const { tab, ref } = c.spot.key as { tab: string; ref: string }; const sheet = info.findIndex((k) => k.name === tab); if (sheet < 0) throw Error(tx('시트 이름이 바뀌었어요. 먼저 저장해 주세요', 'The sheet was renamed. Save first')); if (list.some((m) => m.tab === tab && m.cell === ref)) throw Error(tx('이 칸에는 이미 메모가 있어요. 그 메모를 고치거나 답글을 달아 주세요', 'This cell already has a comment. Edit it or reply to it'));
        const s = await fresh(sheet); const d = await z.xml(s.old); const root = d.documentElement; const q = (n: string) => d.createElementNS(root.namespaceURI, root.prefix ? `${root.prefix}:${n}` : n); const authors = kid(root, 'authors')!; let a = [...authors.children].findIndex((k) => k.textContent === c.who); if (a < 0) { const e = q('author'); e.textContent = c.who; authors.append(e); a = authors.children.length - 1; }
        const e = q('comment'); e.setAttribute('ref', ref); e.setAttribute('authorId', String(a)); e.setAttribute('shapeId', '0'); setText(e, clean(c.text)); const cl = kid(root, 'commentList')!; const [r, k] = rowCol(ref); const next = [...cl.children].find((x) => { const [r2, k2] = rowCol(attr(x, 'ref')!); return r2 > r || (r2 === r && k2 > k); }); cl.insertBefore(e, next ?? null); z.touch(s.old);
        const v = await z.text(s.vml); const max = Math.max((sheet + 1) * 1024, ...[...v.matchAll(/_x0000_s(\d+)/g)].map((m) => Number(m[1]))); const at = v.lastIndexOf('</xml>'); if (at < 0) throw Error(tx('이 시트에는 메모를 달 수 없어요', 'You can\'t add comments to this sheet')); z.write(s.vml, v.slice(0, at) + shape(ref, max + 1) + v.slice(at)); return z.bytes();
      }
      const m = list.find((k) => k.id === c.id)!; const s = info[m.p!]; const n = node.get(c.id)!;
      if (c.op === 'reply') { if (m.alone) throw Error(tx('엑셀의 이 메모에는 답글이 없어요. 고치기로 이어 써 주세요', 'This kind of Excel note has no replies. Edit the note instead')); const top = m.parent ?? m.id; const d = await z.xml(s.thread!); const e = d.createElementNS(T, 'threadedComment'); for (const [k, v] of [['ref', m.cell!], ['dT', new Date().toISOString().slice(0, 22)], ['personId', await me(c.who)], ['id', guid()], ['parentId', top]]) e.setAttribute(k, v); const t = d.createElementNS(T, 'text'); t.textContent = clean(c.text); e.append(t); d.documentElement.append(e); z.touch(s.thread!); await sync(m.p!, top); return z.bytes(); }
      if (m.alone) { z.touch(s.old!); if (c.op === 'edit') setText(n, clean(c.text)); else { n.remove(); await noShape(m.p!, m.cell!); } return z.bytes(); }
      z.touch(s.thread!); if (c.op === 'edit') { const t = kid(n, 'text')!; t.textContent = clean(c.text); kid(n, 'mentions')?.remove(); } else for (const k of list) if (k.id === c.id || k.parent === c.id) node.get(k.id)!.remove();
      await sync(m.p!, m.parent ?? m.id); if (c.op === 'remove' && !m.parent) await noShape(m.p!, m.cell!); return z.bytes();
    },
  };
}
export const cellSpot = (tab: string, ref: string) => ({ p: 0, r: [], label: short(`${tab} · ${ref}`), key: { tab, ref } });
