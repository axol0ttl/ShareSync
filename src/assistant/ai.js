import { send } from './api';
import { filled, candidate } from './fields';

function describe(field) {
  const data = { kind: field.kind, caption: field.caption, choices: field.options.map(o => o.text), occupied: filled(field) };
  if (field.drop) {
    data.group = field.group;
    data.repeatable = field.options.flatMap((o, i) => o.repeat ? [i] : []);
    if (data.occupied) data.selected = field.options.findIndex(o => o.value === field.input.value);
  }
  return data;
}

export async function solveGroups(groups) {
  const answers = groups.map(g => g.fields.map(() => []));
  const notices = new Set();
  const diagnostics = [];
  for (const [i, group] of groups.entries()) {
    const fields = group.fields.map(describe);
    if (fields.every(f => f.occupied)) continue;
    try {
      const result = await send('ai', { question: { text: group.q, context: group.wire.full, fields } });
      if (result.notice) {
        notices.add(result.notice);
        if (result.diagnostic) diagnostics.push('Задание ' + (i + 1) + '\n' + result.diagnostic);
        if (result.fatal) break;
        continue;
      }
      const used = new Set();
      const card = (f, index) => f.group + '/' + f.options[index].value;
      for (const [j, f] of group.fields.entries()) {
        if (f.drop && fields[j].occupied) used.add(card(f, fields[j].selected));
      }
      for (const [j, f] of group.fields.entries()) {
        const value = result.answers[j];
        if (fields[j].occupied || value == null) continue;
        const plan = f.kind === 'text' ? { value: typeof value === 'string' ? value : '' } : { picks: value };
        const a = candidate(f, result.source, plan);
        if (!a) continue;
        if (f.drop && !f.options[a.picks[0]].repeat) {
          const key = card(f, a.picks[0]);
          if (used.has(key)) continue;
          used.add(key);
        }
        answers[i][j].push(a);
      }
    } catch (e) {
      notices.add(e.message);
      // Repeating the same failed request for every question can consume quota.
      break;
    }
  }
  if (!notices.size && !answers.some(group => group.some(list => list.length)))
    notices.add('ИИ не предложил подходящих ответов для пустых полей.');
  return { answers, notices: [...notices], diagnostics };
}
