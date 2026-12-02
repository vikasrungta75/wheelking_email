import React from 'react';

/** Minimal markdown: headings, bold, italics, code, bullet and numbered lists, paragraphs. */
function inline(text: string, key: string | number): React.ReactNode {
	const parts = text.split(/(\*\*[^*]+\*\*|_[^_]+_|`[^`]+`)/g).filter(Boolean);
	return <React.Fragment key={key}>{parts.map((p, i) => p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith('_') && p.endsWith('_') && p.length > 2 ? <em key={i}>{p.slice(1, -1)}</em> : p)}</React.Fragment>;
}

export function Markdown({ text }: { text: string }) {
	const blocks: React.ReactNode[] = [];
	const lines = (text || '').replace(/\r\n/g, '\n').split('\n');
	let list: { ordered: boolean; items: string[] } | null = null;
	let para: string[] = [];
	const flush = () => {
		if (para.length) { blocks.push(<p key={blocks.length}>{inline(para.join(' '), 0)}</p>); para = []; }
		if (list) { const L = list; blocks.push(L.ordered ? <ol key={blocks.length}>{L.items.map((t, i) => <li key={i}>{inline(t, i)}</li>)}</ol> : <ul key={blocks.length}>{L.items.map((t, i) => <li key={i}>{inline(t, i)}</li>)}</ul>); list = null; }
	};
	for (const raw of lines) {
		const line = raw.trimEnd();
		const h = line.match(/^(#{1,4})\s+(.*)/);
		const b = line.match(/^\s*[-*]\s+(.*)/);
		const o = line.match(/^\s*\d+[.)]\s+(.*)/);
		if (!line.trim()) { flush(); continue; }
		if (h) { flush(); const Tag = (`h${Math.min(4, h[1].length + 2)}`) as any; blocks.push(<Tag key={blocks.length}>{inline(h[2], 0)}</Tag>); continue; }
		if (b || o) {
			if (para.length) { blocks.push(<p key={blocks.length}>{inline(para.join(' '), 0)}</p>); para = []; }
			const ordered = !!o && !b;
			if (!list || list.ordered !== ordered) { if (list) flush(); list = { ordered, items: [] }; }
			list.items.push((b || o)![1]);
			continue;
		}
		if (list && /^\s{2,}/.test(raw)) { list.items[list.items.length - 1] += ` ${line.trim()}`; continue; }
		if (list) flush();
		para.push(line.trim());
	}
	flush();
	return <div className="md">{blocks}</div>;
}
