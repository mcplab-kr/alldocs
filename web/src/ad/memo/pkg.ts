import { t as tx } from '../../i18n';
import JSZip from 'jszip';
import { parsePackageXml, serializeXmlDoc, writePackagePart } from '../../formats/packageXml';

/** 오피스 파일(zip) 속 문서들을 필요한 것만 열고, 고친 것만 다시 쓴다. */
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const XMLNS = 'http://www.w3.org/2000/xmlns/';
export interface Rel { id: string; type: string; path: string }
export class Pkg {
  private docs = new Map<string, Document>(); private dirty = new Set<string>();
  private constructor(readonly zip: JSZip) {}
  static async open(bytes: Uint8Array) { return new Pkg(await JSZip.loadAsync(bytes)); }
  has(path: string) { return !!this.zip.file(path); }
  text(path: string) { const f = this.zip.file(path); if (!f) throw Error(`${tx('없는 부분: ', 'Missing part: ')}${path}`); return f.async('string'); }
  async xml(path: string): Promise<Document> {
    const old = this.docs.get(path); if (old) return old;
    const s = await this.text(path); if (s.includes('<!DOCTYPE')) throw Error(tx('열 수 없는 꼴의 문서예요', 'This document can\'t be opened'));
    const d = parsePackageXml(s); if (d.getElementsByTagName('parsererror').length) throw Error(tx('문서 속이 깨져 있어요', 'This document is damaged')); this.docs.set(path, d); return d;
  }
  /** 이 경로를 고쳤다 */
  touch(path: string) { this.dirty.add(path); }
  make(path: string, xml: string) { const d = parsePackageXml(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`); this.docs.set(path, d); this.dirty.add(path); return d; }
  write(path: string, text: string) { writePackagePart(this.zip, path, text); }
  drop(path: string) { this.docs.delete(path); this.dirty.delete(path); this.zip.remove(path); }

  private relPath(path: string) { const i = path.lastIndexOf('/') + 1; return `${path.slice(0, i)}_rels/${path.slice(i)}.rels`; }
  async rels(path: string): Promise<Rel[]> {
    const p = this.relPath(path); if (!this.has(p) && !this.docs.has(p)) return [];
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    return [...(await this.xml(p)).documentElement.children].filter((r) => r.getAttribute('TargetMode') !== 'External').map((r) => { const t = r.getAttribute('Target') ?? ''; return { id: r.getAttribute('Id') ?? '', type: r.getAttribute('Type') ?? '', path: decodeURI(new URL(t, `http://x/${dir}`).pathname.slice(1)) }; });
  }
  async rel(path: string, end: string) { return (await this.rels(path)).find((r) => r.type.endsWith(end)); }
  /** 관계를 하나 잇고 그 이름표(rIdN)를 돌려준다. target 은 / 로 시작하는 절대 자리 */
  async link(path: string, type: string, to: string) {
    const p = this.relPath(path); const d = this.has(p) || this.docs.has(p) ? await this.xml(p) : this.make(p, `<Relationships xmlns="${REL}"/>`);
    const used = new Set([...d.documentElement.children].map((r) => r.getAttribute('Id'))); let n = used.size + 1; while (used.has(`rId${n}`)) n++;
    const r = d.createElementNS(REL, 'Relationship'); r.setAttribute('Id', `rId${n}`); r.setAttribute('Type', type); r.setAttribute('Target', relative(path, to)); d.documentElement.append(r); this.touch(p); return `rId${n}`;
  }
  async type(path: string, type: string) {
    const d = await this.xml('[Content_Types].xml'); if ([...d.documentElement.children].some((e) => e.getAttribute('PartName') === `/${path}`)) return;
    const e = d.createElementNS(d.documentElement.namespaceURI, 'Override'); e.setAttribute('PartName', `/${path}`); e.setAttribute('ContentType', type); d.documentElement.append(e); this.touch('[Content_Types].xml');
  }
  async ext(ext: string, type: string) {
    const d = await this.xml('[Content_Types].xml'); if ([...d.documentElement.children].some((e) => e.localName === 'Default' && e.getAttribute('Extension')?.toLowerCase() === ext)) return;
    const e = d.createElementNS(d.documentElement.namespaceURI, 'Default'); e.setAttribute('Extension', ext); e.setAttribute('ContentType', type); d.documentElement.prepend(e); this.touch('[Content_Types].xml');
  }
  /** 아직 없는 파일 이름 */
  free(make: (n: number) => string) { let n = 1; while (this.has(make(n)) || this.docs.has(make(n))) n++; return make(n); }
  async bytes(): Promise<Uint8Array> {
    if (Object.keys(this.zip.files).some((n) => /(^|\/)_xmlsignatures\/|^META-INF\/[^/]*signature/i.test(n))) throw Error(tx('전자서명된 문서라 메모를 달면 서명이 깨져요. 그래서 막아 두었어요', 'This document is digitally signed. A comment would break the signature, so it\'s blocked'));
    const kind = this.zip.file('mimetype'); if (kind) this.zip.file('mimetype', await kind.async('uint8array'), { compression: 'STORE' }); // 한글 문서는 이 이름표를 누르지 않은 채 맨 앞에 둔다
    for (const p of this.dirty) writePackagePart(this.zip, p, serializeXmlDoc(this.docs.get(p)!)); this.dirty.clear(); return this.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }); }
}
function relative(from: string, to: string) { const a = from.split('/').slice(0, -1); const b = to.split('/'); while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); } return '../'.repeat(a.length) + b.join('/'); }
export const all = (n: Document | Element, name: string) => [...n.getElementsByTagNameNS('*', name)];
export const kid = (n: Element, name: string) => [...n.children].find((c) => c.localName === name);
export const attr = (n: Element | undefined, name: string) => n && [...n.attributes].find((a) => a.localName === name && a.namespaceURI !== XMLNS)?.value;
/** XML 에 못 넣는 글자를 뺀다 */
export const clean = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').trim();
/** 이름표가 없으면 달고, 모르는 앱은 건너뛰라고 적는다 */
export function ignorable(d: Document, prefix: string, uri: string) {
  const root = d.documentElement; const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
  if (!root.lookupNamespaceURI(prefix)) root.setAttributeNS(XMLNS, `xmlns:${prefix}`, uri);
  const now = root.getAttributeNS(MC, 'Ignorable') ?? ''; if (now.split(/\s+/).includes(prefix)) return;
  if (!root.lookupPrefix(MC)) root.setAttributeNS(XMLNS, 'xmlns:mc', MC);
  root.setAttributeNS(MC, `${root.lookupPrefix(MC) ?? 'mc'}:Ignorable`, `${now} ${prefix}`.trim());
}
