import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { Title } from '../../components/ui';
import Quality from './Quality';
import Knowledge from './Knowledge';
import Prompts from './Prompts';

/** One place for the model and its quality loop: the corrections queue, the knowledge base and the prompts. */
const SECTIONS = [
	{ key: 'corrections', label: 'Corrections & quality', el: <Quality embedded /> },
	{ key: 'knowledge', label: 'Knowledge base', el: <Knowledge embedded /> },
	{ key: 'prompts', label: 'Prompts & evaluation', el: <Prompts embedded /> },
];

export default function AiQuality() {
	const [sp, setSp] = useSearchParams();
	const active = SECTIONS.find((s) => s.key === sp.get('section')) || SECTIONS[0];
	return (
		<div className="page">
			<Title small kw="Model" rest="and quality" sub="How the AI is tuned: corrections from users, the knowledge base it is grounded on, and the versioned prompts." />
			<div className="segmented">
				{SECTIONS.map((s) => (
					<button key={s.key} className={active.key === s.key ? 'on' : ''} onClick={() => setSp(s.key === 'corrections' ? {} : { section: s.key }, { replace: true })}>{s.label}</button>
				))}
			</div>
			{active.el}
		</div>
	);
}
