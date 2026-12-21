import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript embedded into the n8n Code nodes
import { normalizar } from '../infrastructure/n8n/code/normalizador.mjs';
// @ts-expect-error plain JavaScript embedded into the n8n Code nodes
import { entradaOficial, PERGUNTAS_DO_MENU } from '../infrastructure/n8n/code/entrada-oficial.mjs';
// @ts-expect-error plain JavaScript embedded into the n8n Code nodes
import { montarMenu } from '../infrastructure/n8n/code/menu.mjs';

/** The deterministic steps of the WhatsApp orchestrator (infrastructure/n8n). */
const hoje = '2026-10-11';
const saida = (dados: Record<string, unknown>, messages = '') => ({ saida: { messages, dados }, hoje });

describe('normalizador do assistente', () => {
  it('reads the days however they are said', () => {
    expect(normalizar(saida({ tipo_consulta: 'dia', data: 'ontem' })).consulta).toMatchObject({ from: '2026-10-10', to: '2026-10-10' });
    expect(normalizar(saida({ tipo_consulta: 'dia', data: '' })).consulta.from).toBe(hoje);
    expect(normalizar(saida({ tipo_consulta: 'dia', data: '5/10' })).consulta.from).toBe('2026-10-05');
    // "15/12" said in October is last December.
    expect(normalizar(saida({ tipo_consulta: 'dia', data: '15/12' })).consulta.from).toBe('2025-12-15');
    expect(normalizar(saida({ tipo_consulta: 'dia', data: '2026-09-30' })).consulta.from).toBe('2026-09-30');
  });

  it('compares two days, and asks when only one is given', () => {
    const ok = normalizar(saida({ tipo_consulta: 'comparativo', datas: 'hoje, ontem' }));
    expect(ok.acao).toBe('producao');
    expect(ok.consulta.dates).toBe('2026-10-10,2026-10-11');
    expect(normalizar(saida({ tipo_consulta: 'comparativo', datas: 'ontem' })).acao).toBe('conversa');
  });

  it('keeps periods inside today and 62 days', () => {
    const p = normalizar(saida({ tipo_consulta: 'periodo', inicio: '01/01/2026', fim: '30/12/2026' }));
    expect(p.consulta.to).toBe(hoje);
    expect(p.consulta.from).toBe('2026-08-11');
  });

  it('asks the platform for the stops of a day, today when no day is said', () => {
    const today = normalizar(saida({ tipo_consulta: 'paradas', data: '' }));
    expect(today.acao).toBe('paradas');
    expect(today.consulta).toMatchObject({ kind: 'paradas', from: hoje });
    expect(normalizar(saida({ tipo_consulta: 'paradas', data: 'ontem' })).consulta.from).toBe('2026-10-10');
    expect(normalizar(saida({ tipo_consulta: 'agora' })).consulta.kind).toBe('agora');
    expect(normalizar(saida({ tipo_consulta: 'periodo', inicio: '01/10' })).consulta.kind).toBe('periodo');
  });

  it('sends the menu for a greeting and for anything it cannot place', () => {
    expect(normalizar(saida({ tipo_consulta: 'menu' })).acao).toBe('menu');
    expect(normalizar(saida({ tipo_consulta: 'menu' })).instrucao).toMatch(/menu/);
    expect(normalizar(saida({ tipo_consulta: 'xyz' })).acao).toBe('menu');
    expect(normalizar(saida({ tipo_consulta: 'nenhuma' }, 'Agradeça de volta.')).acao).toBe('conversa');
  });

  it('gives the analyses their default periods, closed days only', () => {
    const q = (dados: Record<string, unknown>) => normalizar(saida(dados)).consulta;
    expect(q({ tipo_consulta: 'mes' })).toMatchObject({ kind: 'mes', from: '2026-10-01' });
    expect(q({ tipo_consulta: 'mes', data: '15/09' })).toMatchObject({ kind: 'mes', from: '2026-09-01' });
    expect(q({ tipo_consulta: 'perdas' })).toMatchObject({ kind: 'perdas', from: '2026-10-04', to: '2026-10-10' });
    expect(q({ tipo_consulta: 'turnos' })).toMatchObject({ kind: 'turnos', from: '2026-09-27', to: '2026-10-10' });
    expect(q({ tipo_consulta: 'horas', inicio: '01/10', fim: 'hoje' })).toMatchObject({ from: '2026-10-01', to: '2026-10-10' });
    expect(q({ tipo_consulta: 'perdas', inicio: '01/01/2026', fim: '30/09/2026' })).toMatchObject({ from: '2026-08-31', to: '2026-09-30' });
    expect(q({ tipo_consulta: 'porque' })).toMatchObject({ kind: 'porque', from: '2026-10-10' });
    expect(q({ tipo_consulta: 'porque', data: 'hoje' }).kind).toBe('agora');
    expect(q({ tipo_consulta: 'perdas', inicio: 'hoje', fim: 'hoje' }).kind).toBe('paradas');
    expect(q({ tipo_consulta: 'ranking' })).toMatchObject({ kind: 'ranking', from: '2026-10-10', to: '2026-10-10' });
    expect(q({ tipo_consulta: 'status' }).kind).toBe('status');
    expect(q({ tipo_consulta: 'tendencia' }).kind).toBe('tendencia');
  });

  it('lets the router talk when it has something to ask', () => {
    expect(normalizar(saida({ tipo_consulta: 'dia' }, 'Pergunte qual equipamento')).acao).toBe('conversa');
    expect(normalizar(saida({ tipo_consulta: 'agora', equipamento: 'capixaba' })).consulta.device).toBe('capixaba');
  });
});

describe('entrada pela API oficial', () => {
  const texto = (from: string, body: string) => ({ messages: [{ from, id: 'wamid.1', type: 'text', text: { body } }] });

  it('reads a text in the trigger shape and in the raw webhook shape', () => {
    expect(entradaOficial([texto('554791457639', ' oi ')])).toEqual([
      { jid: '554791457639@s.whatsapp.net', phone: '554791457639', text: 'oi', messageId: 'wamid.1' },
    ]);
    const bruto = { body: { object: 'whatsapp_business_account', entry: [{ changes: [{ value: texto('5547999015533', 'ontem?') }] }] } };
    expect(entradaOficial([bruto])[0].text).toBe('ontem?');
  });

  it('ignores status updates and empty messages', () => {
    expect(entradaOficial([{ statuses: [{ id: 'x', status: 'read' }] }])).toEqual([]);
    expect(entradaOficial([texto('554791457639', '   ')])).toEqual([]);
  });

  it('passes a voice message on with its media id, to be transcribed', () => {
    const audio = { messages: [{ from: '5547999015533', id: 'w3', type: 'audio', audio: { id: 'MEDIA1', mime_type: 'audio/ogg; codecs=opus', voice: true } }] };
    expect(entradaOficial([audio])).toEqual([
      { jid: '5547999015533@s.whatsapp.net', phone: '5547999015533', text: '', messageId: 'w3', audioId: 'MEDIA1' },
    ]);
  });

  it('turns the summary button into the question for that day', () => {
    const botao = { messages: [{ from: '5547999015533', id: 'w2', type: 'button', button: { payload: 'resumo:2026-11-21', text: 'Ver resumo' } }] };
    expect(entradaOficial([botao])[0].text).toBe('Como foi a produção do dia 2026-11-21?');
  });
});

describe('menu do assistente', () => {
  const linhas = (menu: { interactive: { action: { sections: Array<{ rows: Array<{ id: string; title: string; description: string }> }> } } }) =>
    menu.interactive.action.sections[0].rows;

  it('fits the WhatsApp list limits', () => {
    const menu = montarMenu({ nome: 'Gustavo Adriano', equipamentos: ['A'], para: '5547999015533@s.whatsapp.net' });
    expect(menu.to).toBe('5547999015533');
    expect(menu.interactive.body.text).toContain('Oi, Gustavo!');
    expect(menu.interactive.action.button.length).toBeLessThanOrEqual(20);
    expect(linhas(menu).length).toBeLessThanOrEqual(10);
    for (const row of linhas(menu)) {
      expect(row.title.length).toBeLessThanOrEqual(24);
      expect(row.description.length).toBeLessThanOrEqual(72);
    }
  });

  it('shows the owner view only to who has more than one plant', () => {
    const uma = linhas(montarMenu({ nome: 'X', equipamentos: ['A'], para: '1' })).map((row) => row.id);
    const varias = linhas(montarMenu({ nome: 'X', equipamentos: ['A', 'B'], para: '1' })).map((row) => row.id);
    expect(uma).toContain('q:agora');
    expect(uma).not.toContain('q:ranking');
    expect(varias).toContain('q:status');
    expect(varias).toContain('q:ranking');
  });

  it('turns every row tapped into a written question', () => {
    const ids = [
      ...linhas(montarMenu({ nome: 'X', equipamentos: ['A'], para: '1' })),
      ...linhas(montarMenu({ nome: 'X', equipamentos: ['A', 'B'], para: '1' })),
    ].map((row) => row.id.slice(2));
    for (const id of ids) expect(PERGUNTAS_DO_MENU[id]).toBeTruthy();
    const toque = { messages: [{ from: '5547999015533', id: 'w3', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'q:mes', title: 'Como fecha o mês' } } }] };
    expect(entradaOficial([toque])[0].text).toBe('Como vai fechar o mês?');
  });
});
