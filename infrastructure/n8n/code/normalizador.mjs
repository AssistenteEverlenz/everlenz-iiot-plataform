// Normalizador determinístico do roteador do assistente (Code node logo após o "AI Roteador").
//
// O LLM entende a pergunta e extrai os campos; este código decide o que de fato será consultado:
// converte datas ("hoje", "ontem", "15/09", "2026-09-15") para AAAA-MM-DD a partir de DATA_ATUAL,
// completa o que falta com o padrão da pergunta, limita períodos e só deixa passar uma consulta
// que a plataforma consegue responder. Sem rede e sem LLM: testável (tests/n8n-code.test.ts).
//
// ENTRADA: { saida: { messages, dados }, hoje: 'AAAA-MM-DD' }
// SAÍDA:   { acao: 'agora' | 'producao' | 'paradas' | 'analise' | 'menu' | 'conversa', instrucao,
//            consulta: { kind, from, to, dates, device } }
// kind é o que a plataforma responde (/api/n8n/whatsapp/answer): agora, dia, paradas, periodo,
// comparativo, e as análises mes, perdas, porque, tendencia, turnos, horas, ranking, status.
// A resposta já vem escrita pela plataforma, no layout do resumo diário. "menu" manda a lista de
// perguntas (menu.mjs); onde não há lista (Evolution), a instrução vai para a mensageira.

export function normalizar({ saida, hoje }) {
  const dados = (saida && saida.dados) || {};
  const texto = (v) => String(v == null ? '' : v).trim();
  const messages = texto(saida && saida.messages);

  const iso = (date) => date.toISOString().slice(0, 10);
  const base = new Date(`${hoje}T12:00:00Z`);
  const somaDias = (dia, n) => {
    const d = new Date(`${dia}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return iso(d);
  };
  const semAcento = (v) =>
    texto(v)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();

  /** Uma data dita de qualquer jeito, em AAAA-MM-DD; '' quando não dá para entender. */
  function data(valor) {
    const v = semAcento(valor);
    if (!v) return '';
    if (v === 'hoje' || v === 'agora') return hoje;
    if (v === 'ontem') return somaDias(hoje, -1);
    if (v === 'anteontem') return somaDias(hoje, -2);
    let m = v.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = v.match(/^(\d{1,2})[-./](\d{1,2})(?:[-./](\d{2,4}))?$/);
    if (m) {
      let ano = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : base.getUTCFullYear();
      const dia = `${ano}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      // "15/12" dito em janeiro é o dezembro que passou.
      if (!m[3] && dia > hoje) ano -= 1;
      return `${ano}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    }
    return '';
  }
  const valida = (dia) => /^\d{4}-\d{2}-\d{2}$/.test(dia) && !Number.isNaN(new Date(`${dia}T12:00:00Z`).getTime());

  const device = texto(dados.equipamento);
  const conversa = (instrucao) => ({ acao: 'conversa', instrucao, consulta: null });

  const tipo = semAcento(dados.tipo_consulta);
  const analise = (kind, extra = {}) => ({ acao: 'analise', instrucao: '', consulta: { dates: '', device, ...extra, kind } });

  // Cumprimento, "menu", "ajuda", "o que você faz": a lista do que dá para perguntar.
  if (tipo === 'menu') return { acao: 'menu', instrucao: MENU_FALADO, consulta: null };

  // O roteador pediu para conversar (agradecimento, dado faltando): segue a instrução dele.
  if (messages) return conversa(messages);

  if (tipo === 'status') return analise('status');
  if (tipo === 'tendencia') return analise('tendencia');

  if (tipo === 'mes') {
    const dia = data(dados.data) || hoje;
    const mes = (valida(dia) && dia <= hoje ? dia : hoje).slice(0, 7);
    return analise('mes', { from: `${mes}-01` });
  }

  if (tipo === 'porque') {
    const dia = data(dados.data) || somaDias(hoje, -1);
    if (!valida(dia) || dia > hoje) return conversa('Pergunte, com leveza, de qual dia a pessoa quer entender o resultado.');
    // O dia em andamento ainda não tem porquê: a foto de agora já traz a média ao lado.
    if (dia === hoje) return { acao: 'agora', instrucao: '', consulta: { device, kind: 'agora' } };
    return analise('porque', { from: dia, to: dia });
  }

  if (tipo === 'perdas' || tipo === 'turnos' || tipo === 'horas' || tipo === 'ranking') {
    const ontem = somaDias(hoje, -1);
    const recua = tipo === 'perdas' ? 6 : tipo === 'ranking' ? 0 : 13;
    let fim = data(dados.fim) || data(dados.data) || ontem;
    let inicio = data(dados.inicio) || data(dados.data) || somaDias(fim, -recua);
    if (!valida(inicio) || !valida(fim)) return conversa('Pergunte, com leveza, de qual período a pessoa quer a análise.');
    if (inicio > fim) [inicio, fim] = [fim, inicio];
    if (fim > hoje) fim = hoje;
    // Só hoje: as perdas de hoje são as paradas de hoje.
    if (inicio === hoje && tipo === 'perdas')
      return { acao: 'paradas', instrucao: '', consulta: { from: hoje, to: hoje, dates: '', device, tipo: 'paradas', kind: 'paradas' } };
    // Os dias fechados contam; hoje ainda está em andamento.
    if (fim === hoje && inicio < hoje) fim = ontem;
    if (inicio === hoje) [inicio, fim] = [ontem, ontem];
    // Até 31 dias: a plataforma lê cada dia inteiro.
    if (somaDias(inicio, 30) < fim) inicio = somaDias(fim, -30);
    return analise(tipo, { from: inicio, to: fim });
  }
  if (tipo === 'agora') return { acao: 'agora', instrucao: '', consulta: { device, kind: 'agora' } };

  if (tipo === 'paradas') {
    const dia = data(dados.data) || hoje;
    if (!valida(dia) || dia > hoje) return conversa('Pergunte, com leveza, de qual dia a pessoa quer ver as paradas.');
    return { acao: 'paradas', instrucao: '', consulta: { from: dia, to: dia, dates: '', device, tipo: 'paradas', kind: 'paradas' } };
  }

  if (tipo === 'dia') {
    const dia = data(dados.data) || hoje;
    if (!valida(dia)) return conversa('Pergunte, com leveza, de qual dia a pessoa quer saber a produção.');
    if (dia > hoje)
      return conversa(`Explique que ${dia.split('-').reverse().join('/')} ainda não aconteceu e pergunte se ela quer outro dia.`);
    return { acao: 'producao', instrucao: '', consulta: { from: dia, to: dia, dates: '', device, tipo: 'dia', kind: 'dia' } };
  }

  if (tipo === 'periodo') {
    let inicio = data(dados.inicio);
    let fim = data(dados.fim) || hoje;
    if (!inicio) return conversa('Pergunte a partir de que dia a pessoa quer o período.');
    if (inicio > fim) [inicio, fim] = [fim, inicio];
    if (fim > hoje) fim = hoje;
    // Mais de 62 dias vira os últimos 62: a resposta ainda cabe numa mensagem.
    if (somaDias(inicio, 61) < fim) inicio = somaDias(fim, -61);
    return { acao: 'producao', instrucao: '', consulta: { from: inicio, to: fim, dates: '', device, tipo: 'periodo', kind: 'periodo' } };
  }

  if (tipo === 'comparativo') {
    const lista = (Array.isArray(dados.datas) ? dados.datas : texto(dados.datas).split(/[,;]| e /))
      .map(data)
      .filter(valida)
      .filter((dia) => dia <= hoje);
    const unicas = [...new Set(lista)].sort();
    if (unicas.length < 2)
      return conversa('Pergunte quais dois dias a pessoa quer comparar (por exemplo "ontem e hoje" ou "10/10 e 11/10").');
    return {
      acao: 'producao',
      instrucao: '',
      consulta: { from: unicas[0], to: unicas.at(-1), dates: unicas.slice(0, 7).join(','), device, tipo: 'comparativo', kind: 'comparativo' },
    };
  }

  return { acao: 'menu', instrucao: MENU_FALADO, consulta: null };
}

const MENU_FALADO =
  'Cumprimente pelo primeiro nome e diga em poucas linhas o que dá para perguntar: produção de agora, ' +
  'de um dia, da semana, como fecha o mês, onde perdeu produção, por que um dia rendeu diferente, ' +
  'tendência semana a semana, comparar turnos, melhores horários, as paradas e, com mais de uma ' +
  'cerâmica, o ranking. Diga que pode escrever ou mandar áudio e que "menu" mostra isto de novo.';
