/* Painel das Bolinhas (docs/painel.md no repositório privado). Lê, pela API do GitHub e com a chave guardada só neste
   aparelho, os arquivos que o notebook e a nuvem escrevem em referencias/painel/ do repositório privado:
   dados.json (o notebook, no fim de cada tarefa), nuvem.json (o GitHub Actions, no botão "Atualizar métricas" e a cada
   3 h) e sugestoes/*.json (o que se escreve aqui; os agentes respondem no mesmo arquivo). Desde 29/11/2026 (o
   laboratório, docs/variedade.md): "Aprovar" mostra os protótipos de dados.json (laboratorio), com a prévia
   (previas/<id>.jpg), e os botões gravam aprovacoes/<id>.json, que o notebook aplica (ferramentas/laboratorio.py). */
'use strict';

const TZ = 'America/Sao_Paulo';
const CHAVE_CFG = 'painel.cfg.v1';
const REPO_PADRAO = 'eudouglasnery/dopamineorbit';
const WORKFLOW = 'painel.yml';
const DIR = 'referencias/painel';

const CONTA_COR = { principal: 'var(--principal)', merges: 'var(--merges)', studio: 'var(--studio)', 'as duas': 'var(--ink-2)' };
const ETAPAS = {
  producao: 'Produção', merges: 'Merges', desempenho: 'Desempenho', tendencias: 'Pesquisa da semana',
  melhorias: 'Melhorias', radar: 'Radar', geral: 'Geral',
};
const PARA_TEXTO = {
  producao: 'a produção (os 3 vídeos de bolinha, às 23h)', merges: 'os merges (às 04:30)',
  desempenho: 'o desempenho (às 10:17)', tendencias: 'a pesquisa da semana (domingo)',
  melhorias: 'as melhorias (quarta e sábado)', radar: 'o radar (às 22:30)', geral: 'geral (a desempenho atende, às 10:17)',
};
const ESTADO_SUG = {
  aberta: ['Aberta', 'info'], pergunta: ['Pergunta para você', 'aviso'], feita: ['Feita', 'ok'],
  anotada: ['Anotada', 'neutro'], recusada: ['Recusada', 'erro'], arquivada: ['Arquivada', 'neutro'],
};
const REDE = { tiktok: 'TikTok', youtube: 'YouTube' };

const S = {
  cfg: null, dados: null, nuvem: null, sugestoes: [], aprovacoes: [], previas: {}, videos: {}, contas: [], carregado: null, erro: null,
  aba: 'hoje', conta: 'tt_principal', filtroRel: 'todos', abertos: new Set(), coleta: null,
};

// ------------------------------------------------------------------ utilidades
const $ = (sel) => document.querySelector(sel);
function h(tag, attrs, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'cor') e.style.setProperty('--cor', v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat(Infinity)) if (f != null && f !== false) e.append(f instanceof Node ? f : String(f));
  return e;
}
const NS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs, ...filhos) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v);
  for (const f of filhos.flat()) if (f != null) e.append(f instanceof Node ? f : String(f));
  return e;
}
const ICONES = {
  ok: 'M3 8.5 6.5 12 13 4.5', erro: 'M4 4l8 8M12 4l-8 8', aviso: 'M8 3.5v5.5M8 12v.5', info: 'M8 7v5M8 4v.5',
  relogio: 'M8 4v4l2.5 1.5', neutro: 'M4 8h8',
};
function icone(nome) {
  return sv('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
    sv('path', { d: ICONES[nome] || ICONES.neutro, fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}
function chip(texto, tipo = 'neutro', comIcone = true) {
  const cls = { ok: 'chip-ok', erro: 'chip-erro', aviso: 'chip-aviso', info: 'chip-info', neutro: '' }[tipo] || '';
  return h('span', { class: `chip ${cls}` }, comIcone && tipo !== 'neutro' ? icone(tipo === 'info' ? 'relogio' : tipo) : null, texto);
}
function chipConta(conta, texto) {
  return h('span', { class: 'chip chip-conta', cor: CONTA_COR[conta] || 'var(--ink-3)' }, texto || rotuloConta(conta));
}
function rotuloConta(c) { return c === 'principal' ? 'Principal' : c === 'merges' ? 'Merges' : c === 'studio' ? 'Studio Code' : c === 'as duas' ? 'As duas' : (c || '—'); }

const fmtInt = new Intl.NumberFormat('pt-BR');
function num(n) { return n == null || isNaN(n) ? '—' : fmtInt.format(Math.round(n)); }
function curto(n) {
  if (n == null || isNaN(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: a >= 1e7 ? 0 : 1 })} mi`;
  if (a >= 1e4) return `${(n / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
  if (a >= 1e3) return `${(n / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return fmtInt.format(Math.round(n));
}
function pct(n, casas = 0) { return n == null || isNaN(n) ? '—' : `${Number(n).toLocaleString('pt-BR', { maximumFractionDigits: casas })}%`; }
function dinheiro(n) { return n == null ? '—' : `US$ ${Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function mediana(xs) {
  const v = xs.filter((x) => x != null && !isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
const ms = (iso) => { const t = Date.parse(iso); return isNaN(t) ? null : t; };

// as datas sempre no horário de Brasília (é o das tarefas)
const fmtPartes = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
function partes(t) {
  const p = {};
  for (const x of fmtPartes.formatToParts(new Date(t))) p[x.type] = x.value;
  p.weekday = (p.weekday || '').replace('.', '');
  return p;
}
function diaChave(t) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
}
function minutosDoDia(t) { const p = partes(t); return (+p.hour % 24) * 60 + +p.minute; }
function diaSemana(t) {
  const n = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(new Date(t));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(n);
}
function quando(iso, { semHora = false } = {}) {
  const t = ms(iso);
  if (t == null) return '—';
  const p = partes(t);
  const hoje = diaChave(Date.now()), d = diaChave(t), ontem = diaChave(Date.now() - 864e5), amanha = diaChave(Date.now() + 864e5);
  const dia = d === hoje ? 'hoje' : d === ontem ? 'ontem' : d === amanha ? 'amanhã' : `${p.weekday} ${p.day}/${p.month}`;
  return semHora ? dia : `${dia} ${p.hour}:${p.minute}`;
}
function ha(iso) {
  const t = ms(iso);
  if (t == null) return '—';
  const s = (Date.now() - t) / 1000;
  if (s < -60) return `em ${duracao(-s)}`;
  if (s < 90) return 'agora há pouco';
  return `há ${duracao(s)}`;
}
function duracao(s) {
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} dias`;
}

function md(texto, puro = false) {
  if (!texto) return h('div', { class: 'md' }, '—');
  if (puro || !window.marked || !window.DOMPurify) return h('div', { class: 'md puro' }, texto);
  const html = window.DOMPurify.sanitize(window.marked.parse(texto, { breaks: false, gfm: true }));
  const e = h('div', { class: 'md', html });
  e.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener'; });
  return e;
}

let avisoTimer = null;
function avisar(texto, ms_ = 3500) {
  const e = $('#aviso');
  e.textContent = texto;
  e.hidden = false;
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => { e.hidden = true; }, ms_);
}

// ------------------------------------------------------------------ a configuração (só neste aparelho)
function lerCfg() {
  try { const c = JSON.parse(localStorage.getItem(CHAVE_CFG) || 'null'); return c && c.token ? c : null; } catch { return null; }
}
function gravarCfg(c) {
  try { if (c) localStorage.setItem(CHAVE_CFG, JSON.stringify(c)); else localStorage.removeItem(CHAVE_CFG); } catch { /* sem armazenamento */ }
}

// ------------------------------------------------------------------ a API do GitHub
class ErroGH extends Error {
  constructor(status, texto) { super(`GitHub ${status}`); this.status = status; this.texto = texto; }
}
async function gh(caminho, { metodo = 'GET', corpo, aceita = 'application/vnd.github+json' } = {}) {
  const r = await fetch(`https://api.github.com${caminho}`, {
    method: metodo, cache: 'no-store',
    headers: {
      Authorization: `Bearer ${S.cfg.token}`, Accept: aceita, 'X-GitHub-Api-Version': '2022-11-28',
      ...(corpo ? { 'Content-Type': 'application/json' } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  if (!r.ok) throw new ErroGH(r.status, await r.text().catch(() => ''));
  return r;
}
async function lerArquivo(caminho) {
  try {
    const r = await gh(`/repos/${S.cfg.repo}/contents/${caminho}?ref=main`, { aceita: 'application/vnd.github.raw+json' });
    return JSON.parse(await r.text());
  } catch (e) {
    if (e instanceof ErroGH && e.status === 404) return null;
    throw e;
  }
}
async function lerSugestoes() { return lerPasta('sugestoes'); }
async function lerPasta(pasta) {
  const [dono, nome] = S.cfg.repo.split('/');
  const r = await gh('/graphql', {
    metodo: 'POST',
    corpo: {
      query: `query($o:String!,$n:String!,$e:String!){repository(owner:$o,name:$n){object(expression:$e){... on Tree{entries{name oid object{... on Blob{text}}}}}}}`,
      variables: { o: dono, n: nome, e: `main:${DIR}/${pasta}` },
    },
  });
  const j = await r.json();
  const entradas = j?.data?.repository?.object?.entries || [];
  const lista = [];
  for (const en of entradas) {
    if (!en.name.endsWith('.json') || !en.object?.text) continue;
    try { lista.push({ ...JSON.parse(en.object.text), _sha: en.oid, _arquivo: `${DIR}/${pasta}/${en.name}` }); } catch { /* arquivo quebrado */ }
  }
  return lista;
}
function base64(texto) {
  const b = new TextEncoder().encode(texto);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
async function gravarSugestao(sug, mensagem) {
  const { _sha, _arquivo, ...limpa } = sug;
  const caminho = _arquivo || `${DIR}/sugestoes/${sug.id}.json`;
  const r = await gh(`/repos/${S.cfg.repo}/contents/${caminho}`, {
    metodo: 'PUT',
    corpo: { message: mensagem, content: base64(`${JSON.stringify(limpa, null, 1)}\n`), branch: 'main', ...(_sha ? { sha: _sha } : {}) },
  });
  const j = await r.json();
  return { ...limpa, _sha: j?.content?.sha, _arquivo: caminho };
}

// ------------------------------------------------------------------ carregar
async function carregar({ silencioso = false } = {}) {
  document.body.classList.add('ocupado');
  try {
    const [dados, nuvem, sugestoes, aprovacoes] = await Promise.all([
      lerArquivo(`${DIR}/dados.json`),
      lerArquivo(`${DIR}/nuvem.json`).catch(() => null),
      lerSugestoes().catch(() => S.sugestoes),
      lerPasta('aprovacoes').catch(() => S.aprovacoes),
    ]);
    S.aprovacoes = aprovacoes || [];
    S.dados = dados;
    S.nuvem = nuvem;
    S.sugestoes = sugestoes || [];
    S.erro = null;
    S.carregado = new Date().toISOString();
    S.contas = dados ? mesclarContas(dados, nuvem) : [];
    if (!silencioso) avisar('Dados carregados');
  } catch (e) {
    S.erro = e;
    if (e instanceof ErroGH && (e.status === 401 || e.status === 403)) {
      S.erro.mensagem = e.status === 401 ? 'A chave do GitHub não vale mais (venceu ou foi apagada). Cole uma nova nos ajustes.'
        : 'O GitHub recusou a leitura: confira se a chave dá acesso ao repositório (Contents) ou espere uns minutos (limite de uso).';
    } else {
      S.erro.mensagem = 'Não consegui falar com o GitHub. Confira a internet e toque em recarregar.';
    }
  } finally {
    document.body.classList.toggle('ocupado', !!S.coleta);
    render();
  }
}

// ------------------------------------------------------------------ o modelo: o notebook + a nuvem
function mesclarFotos(a, b) {
  const m = new Map();
  for (const [t, v] of [...(a || []), ...(b || [])]) { const x = ms(t); if (x != null && v != null) m.set(x, v); }
  return [...m.entries()].sort((p, q) => p[0] - q[0]);
}
function mesclarContas(dados, nuvem) {
  const limite = Date.now() - 30 * 864e5;
  return (dados.contas || []).map((c) => {
    const nc = nuvem?.contas?.[c.id] || null;
    const vids = new Map((c.videos || []).map((v) => [v.id, { ...v }]));
    for (const [id, x] of Object.entries(nc?.videos || {})) {
      let v = vids.get(id);
      if (!v) {
        if (!x.ts || ms(x.ts) < limite) continue;          // os antigos que o notebook não acompanha ficam de fora
        v = { id, titulo: x.t, criado: x.ts, url: urlVideo(c, id), fotos: [] };
        vids.set(id, v);
      }
      if (!v.criado && x.ts) v.criado = x.ts;
      if (nc.em && x.v != null && (!v.em || ms(nc.em) > ms(v.em))) {
        v.views = x.v; v.em = nc.em;
        if (x.l != null) v.curtidas = x.l;
        if (x.c != null) v.comentarios = x.c;
        if (x.s != null) v.compart = x.s;
        if (x.f != null) v.salvos = x.f;
      }
    }
    for (const v of vids.values()) {
      v.serie = mesclarFotos(v.fotos, nuvem?.fotos?.[v.id]);
      if (!v.nome && v.criado) {                          // um vídeo que só a nuvem viu: o nome pela hora da fila
        const f = (dados.fila || []).find((x) => x.conta === c.conta && Math.abs(ms(x.quando) - ms(v.criado)) < 40 * 60e3);
        if (f) v.nome = f.nome;
      }
    }
    const seg = mesclarFotos(c.seguidores, (nuvem?.historico?.[c.id] || []).filter((p) => p[1] != null).map((p) => [p[0], p[1]]));
    const videos = [...vids.values()].sort((a, b) => (ms(b.criado) || 0) - (ms(a.criado) || 0));
    marcarBombando(videos);
    return { ...c, videos, serieSeg: seg, nuvemConta: nc };
  });
}
function urlVideo(c, id) {
  return c.rede === 'youtube' ? `https://www.youtube.com/shorts/${id}` : `${c.url}/video/${id}`;
}
// o BOMBANDO das regras: 3 vezes a mediana dos 5 anteriores do mesmo perfil e 20 mil
function marcarBombando(videos) {
  const asc = [...videos].reverse();
  asc.forEach((v, i) => {
    const ant = asc.slice(Math.max(0, i - 5), i).map((x) => x.views);
    const m = mediana(ant);
    v.bombando = ant.length >= 3 && m != null && v.views >= 3 * m && v.views >= 20000;
  });
}
function ganho(v, horas) {
  const f = v.serie || [];
  if (!f.length) return null;
  const fim = f[f.length - 1];
  const alvo = fim[0] - horas * 3600e3;
  const criado = ms(v.criado);
  if (criado != null && criado >= alvo) return fim[1];
  let base = null;
  for (const p of f) if (p[0] <= alvo + 3 * 3600e3 && p[0] >= alvo - 8 * 3600e3) base = p;
  if (!base || base[0] === fim[0]) return null;
  return Math.max(0, fim[1] - base[1]);
}
function resumoConta(c) {
  const seg = c.serieSeg;
  const segAtual = seg.length ? seg[seg.length - 1] : null;
  let segDelta = null;
  if (segAtual) {
    const alvo = segAtual[0] - 20 * 3600e3;
    const ant = [...seg].reverse().find((p) => p[0] <= alvo);
    if (ant) segDelta = segAtual[1] - ant[1];
  }
  const recentes = c.videos.filter((v) => !v.apagado);
  let soma24 = 0, conta24 = 0;
  for (const v of recentes) { const g = ganho(v, 24); if (g != null) { soma24 += g; conta24 += 1; } }
  const semana = recentes.filter((v) => ms(v.criado) >= Date.now() - 7 * 864e5);
  const ult10 = recentes.slice(0, 10);
  const melhor = recentes.filter((v) => ms(v.criado) >= Date.now() - 3 * 864e5).sort((a, b) => (b.views || 0) - (a.views || 0))[0];
  return {
    seguidores: segAtual ? segAtual[1] : null, segEm: segAtual ? segAtual[0] : null, segDelta,
    views24: conta24 ? soma24 : null, semana: semana.length, viewsSemana: semana.reduce((s, v) => s + (v.views || 0), 0),
    mediana10: mediana(ult10.map((v) => v.views)), melhor, bombando: recentes.filter((v) => v.bombando && ms(v.criado) >= Date.now() - 2 * 864e5),
  };
}

// ------------------------------------------------------------------ a dica (o tooltip dos gráficos e da linha do dia)
function mostrarDica(linhas, x, y) {
  const d = $('#dica');
  d.replaceChildren(...linhas.map((l, i) => h('div', null, i === 0 ? h('b', null, l) : l)));
  d.hidden = false;
  const r = d.getBoundingClientRect();
  const left = Math.min(Math.max(8, x - r.width / 2), window.innerWidth - r.width - 8);
  const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12;
  d.style.left = `${left}px`;
  d.style.top = `${top}px`;
}
function esconderDica() { $('#dica').hidden = true; }
function ligarDica(alvo, linhas) {
  alvo.addEventListener('pointerenter', (e) => mostrarDica(linhas(), e.clientX, e.clientY));
  alvo.addEventListener('pointermove', (e) => mostrarDica(linhas(), e.clientX, e.clientY));
  alvo.addEventListener('pointerleave', esconderDica);
  alvo.addEventListener('pointerdown', (e) => { e.stopPropagation(); mostrarDica(linhas(), e.clientX, e.clientY); });
}

// ------------------------------------------------------------------ gráficos
function escala(max) {
  if (!max || max <= 0) return { max: 1, passos: [0, 1] };
  const bruto = max / 3, pot = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * pot).find((p) => p >= bruto) || pot * 10;
  const topo = Math.ceil(max / passo) * passo;
  const passos = [];
  for (let v = 0; v <= topo + 1e-9; v += passo) passos.push(v);
  return { max: topo, passos };
}
function graficoBarras(caixa, itens, { altura = 190, cor = 'var(--acc)', meta = null, rotulo = curto } = {}) {
  const w = Math.max(280, caixa.clientWidth || 320);
  const esq = 44, dir = 6, topo = 14, base = 22;
  const ih = altura - topo - base, iw = w - esq - dir;
  const max = Math.max(...itens.map((i) => i.v || 0), meta && meta.mostrar ? meta.v : 0);
  const e = escala(max);
  const y = (v) => topo + ih - (v / e.max) * ih;
  const svg = sv('svg', { viewBox: `0 0 ${w} ${altura}`, role: 'img', 'aria-label': caixa.dataset.titulo || 'gráfico de barras' });
  for (const p of e.passos) {
    svg.append(sv('line', { class: p === 0 ? 'base' : 'grade-linha', x1: esq, x2: w - dir, y1: y(p), y2: y(p) }));
    svg.append(sv('text', { class: 'eixo', x: esq - 6, y: y(p) + 4, 'text-anchor': 'end' }, rotulo(p)));
  }
  const n = itens.length || 1, passoX = iw / n, larg = Math.max(3, Math.min(34, passoX - 2));
  const maiores = [...itens].sort((a, b) => (b.v || 0) - (a.v || 0)).slice(0, 2).map((i) => i.chave);
  itens.forEach((it, i) => {
    const x = esq + i * passoX + (passoX - larg) / 2;
    const v = it.v || 0, yy = y(v), alt = Math.max(0, topo + ih - yy);
    const r = Math.min(4, larg / 2, alt);
    const d = alt <= 0 ? '' : `M${x},${topo + ih} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + larg - r} Q${x + larg},${yy} ${x + larg},${yy + r} V${topo + ih} Z`;
    if (d) svg.append(sv('path', { class: `barra${it.fraca ? ' fraca' : ''}`, d, style: `--cor:${it.cor || cor}` }));
    if (maiores.includes(it.chave) && v > 0 && larg >= 10) {
      svg.append(sv('text', { class: 'rotulo-valor', x: x + larg / 2, y: yy - 4, 'text-anchor': 'middle' }, rotulo(v)));
    }
    if (it.eixo && (n <= 12 || i % Math.ceil(n / 8) === 0)) {
      svg.append(sv('text', { class: 'eixo', x: x + larg / 2, y: altura - 6, 'text-anchor': 'middle' }, it.eixo));
    }
    const alvo = sv('rect', { class: 'alvo', x: esq + i * passoX, y: topo, width: passoX, height: ih + base });
    ligarDica(alvo, () => it.dica);
    svg.append(alvo);
  });
  if (meta && meta.mostrar) {
    svg.append(sv('line', { class: 'meta', x1: esq, x2: w - dir, y1: y(meta.v), y2: y(meta.v) }));
    svg.append(sv('text', { class: 'meta-rotulo', x: w - dir, y: y(meta.v) - 4, 'text-anchor': 'end' }, meta.rotulo));
  }
  caixa.replaceChildren(svg);
}
function graficoLinha(caixa, pontos, { altura = 170, cor = 'var(--acc)', rotulo = curto, nome = 'valor' } = {}) {
  const w = Math.max(280, caixa.clientWidth || 320);
  const esq = 48, dir = 10, topo = 12, base = 22;
  const ih = altura - topo - base, iw = w - esq - dir;
  const xs = pontos.map((p) => p[0]), vs = pontos.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let v0 = Math.min(...vs), v1 = Math.max(...vs);
  if (v1 === v0) { v0 -= 1; v1 += 1; }
  const folga = (v1 - v0) * 0.12; v0 = Math.max(0, v0 - folga); v1 += folga;
  const x = (t) => esq + (x1 === x0 ? iw / 2 : ((t - x0) / (x1 - x0)) * iw);
  const y = (v) => topo + ih - ((v - v0) / (v1 - v0)) * ih;
  const svg = sv('svg', { viewBox: `0 0 ${w} ${altura}`, role: 'img', 'aria-label': caixa.dataset.titulo || 'gráfico de linha', style: `--cor:${cor}` });
  for (let i = 0; i <= 3; i++) {
    const v = v0 + ((v1 - v0) * i) / 3;
    svg.append(sv('line', { class: i === 0 ? 'base' : 'grade-linha', x1: esq, x2: w - dir, y1: y(v), y2: y(v) }));
    svg.append(sv('text', { class: 'eixo', x: esq - 6, y: y(v) + 4, 'text-anchor': 'end' }, rotulo(v)));
  }
  const dias = new Set();
  for (const t of xs) {
    const k = diaChave(t);
    if (dias.has(k)) continue;
    dias.add(k);
  }
  let ultimoX = -1e9;
  for (const k of dias) {                                // as datas no eixo, com 46 px entre uma e outra
    const t = Date.parse(`${k}T12:00:00-03:00`);
    if (t < x0 || t > x1 || x(t) - ultimoX < 46 || x(t) < esq + 14 || x(t) > w - dir - 14) continue;
    ultimoX = x(t);
    const p = partes(t);
    svg.append(sv('text', { class: 'eixo', x: x(t), y: altura - 6, 'text-anchor': 'middle' }, `${p.day}/${p.month}`));
  }
  const caminho = pontos.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  svg.append(sv('path', { class: 'area', d: `${caminho} L${x(x1)},${topo + ih} L${x(x0)},${topo + ih} Z` }));
  svg.append(sv('path', { class: 'linha', d: caminho }));
  const ult = pontos[pontos.length - 1];
  svg.append(sv('circle', { class: 'ponto', cx: x(ult[0]), cy: y(ult[1]), r: 5 }));
  svg.append(sv('text', { class: 'rotulo-valor', x: Math.min(x(ult[0]), w - dir) - 8, y: y(ult[1]) - 9, 'text-anchor': 'end' }, num(ult[1])));
  const mira = sv('line', { class: 'mira', y1: topo, y2: topo + ih, visibility: 'hidden' });
  const marca = sv('circle', { class: 'ponto', r: 4, visibility: 'hidden' });
  svg.append(mira, marca);
  const alvo = sv('rect', { class: 'alvo', x: esq, y: topo, width: iw, height: ih });
  const perto = (cx) => {
    const r = svg.getBoundingClientRect();
    const vx = ((cx - r.left) / r.width) * w;
    let melhor = pontos[0];
    for (const p of pontos) if (Math.abs(x(p[0]) - vx) < Math.abs(x(melhor[0]) - vx)) melhor = p;
    return melhor;
  };
  const mover = (e) => {
    const p = perto(e.clientX);
    mira.setAttribute('x1', x(p[0])); mira.setAttribute('x2', x(p[0])); mira.setAttribute('visibility', 'visible');
    marca.setAttribute('cx', x(p[0])); marca.setAttribute('cy', y(p[1])); marca.setAttribute('visibility', 'visible');
    mostrarDica([quando(new Date(p[0]).toISOString()), `${nome}: ${num(p[1])}`], e.clientX, e.clientY);
  };
  alvo.addEventListener('pointermove', mover);
  alvo.addEventListener('pointerdown', (e) => { e.stopPropagation(); mover(e); });
  alvo.addEventListener('pointerleave', () => { mira.setAttribute('visibility', 'hidden'); marca.setAttribute('visibility', 'hidden'); esconderDica(); });
  svg.append(alvo);
  caixa.replaceChildren(svg);
}
// os gráficos se desenham depois de entrar na página (precisam da largura) e de novo quando ela muda
let desenhos = [];
function desenhar(fn) { desenhos.push(fn); }
function desenharTudo() { for (const fn of desenhos) { try { fn(); } catch (e) { console.error(e); } } }

// ------------------------------------------------------------------ o topo: frescor e botões
function renderFrescor() {
  const f = $('#frescor');
  const d = S.dados;
  if (!d) { f.replaceChildren(); return; }
  const nb = ms(d.gerado), nv = ms(S.nuvem?.atualizado);
  const velho = nb != null && Date.now() - nb > 8 * 3600e3;
  f.replaceChildren(
    h('span', null, 'Notebook: ', h('b', null, ha(d.gerado)), velho ? ' (desligado ou sem tarefa desde então)' : ''),
    h('span', null, 'Métricas da nuvem: ', h('b', null, nv ? ha(S.nuvem.atualizado) : 'ainda não rodou')),
  );
  const abertas = S.sugestoes.filter((s) => s.estado === 'pergunta').length;
  const c = $('#contador-sug');
  c.hidden = !abertas;
  c.textContent = abertas;
  const esperando = paraAprovar().filter((p) => !decisaoDe(p.id)).length;
  const ca = $('#contador-apr');
  if (ca) { ca.hidden = !esperando; ca.textContent = esperando; }
}
function renderBotaoColeta() {
  const b = $('#atualizar');
  const r = b.querySelector('.botao-rotulo');
  if (!S.coleta) { b.disabled = false; r.textContent = 'Atualizar métricas'; return; }
  b.disabled = true;
  const s = Math.round((Date.now() - S.coleta.inicio) / 1000);
  const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  r.textContent = S.coleta.estado === 'queued' || S.coleta.estado === 'disparando' ? `Na fila… ${t}` : `Coletando… ${t}`;
}

async function atualizarMetricas() {
  if (S.coleta || !S.cfg) return;
  S.coleta = { inicio: Date.now(), estado: 'disparando' };
  document.body.classList.add('ocupado');
  renderBotaoColeta();
  const relogio = setInterval(renderBotaoColeta, 1000);
  const fim = (texto) => { clearInterval(relogio); S.coleta = null; document.body.classList.remove('ocupado'); renderBotaoColeta(); if (texto) avisar(texto, 6000); };
  try {
    await gh(`/repos/${S.cfg.repo}/actions/workflows/${WORKFLOW}/dispatches`, { metodo: 'POST', corpo: { ref: 'main' } });
  } catch (e) {
    fim(e instanceof ErroGH && e.status === 403 ? 'A chave não pode rodar a coleta: ela precisa da permissão "Actions: Read and write".'
      : 'Não consegui pedir a coleta ao GitHub. Tente de novo em instantes.');
    return;
  }
  const inicio = S.coleta.inicio - 15000;
  let run = null;
  for (let i = 0; i < 90; i++) {                         // até ~12 min
    await new Promise((r) => setTimeout(r, 8000));
    try {
      const r = await gh(`/repos/${S.cfg.repo}/actions/workflows/${WORKFLOW}/runs?per_page=5&event=workflow_dispatch`);
      const j = await r.json();
      run = (j.workflow_runs || []).find((x) => ms(x.created_at) >= inicio) || run;
    } catch { /* tenta de novo */ }
    if (run) {
      S.coleta.estado = run.status;
      if (run.status === 'completed') break;
    }
  }
  if (!run || run.status !== 'completed') { fim('A coleta está demorando. Os números novos aparecem quando ela terminar (toque em recarregar).'); return; }
  if (run.conclusion !== 'success') { fim('A coleta na nuvem falhou. Os números de antes continuam na tela.'); return; }
  await carregar({ silencioso: true });
  const erros = Object.entries(S.nuvem?.contas || {}).filter(([, c]) => c.erro).map(([k]) => nomeConta(k));
  fim(erros.length ? `Métricas atualizadas, menos: ${erros.join(', ')}` : 'Métricas atualizadas');
}
function nomeConta(id) {
  const c = (S.dados?.contas || []).find((x) => x.id === id);
  return c ? `${REDE[c.rede]} ${rotuloConta(c.conta).toLowerCase()}` : id;
}

// ------------------------------------------------------------------ as abas
function render() {
  esconderDica();
  desenhos = [];
  const main = $('#conteudo');
  document.querySelectorAll('#abas a').forEach((a) => { if (a.dataset.aba === S.aba) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('#topo').hidden = !S.cfg;
  if (!S.cfg) { main.replaceChildren(...telaEntrar()); return; }
  renderFrescor();
  renderBotaoColeta();
  if (S.erro && !S.dados) {
    main.replaceChildren(h('section', { class: 'secao' }, h('div', { class: 'cartao alerta alerta-erro' },
      h('span', { class: 'marcador' }, icone('erro')), h('div', null, h('p', { style: 'margin:0' }, S.erro.mensagem),
        h('div', { class: 'form-acoes', style: 'margin-top:10px' }, h('button', { class: 'botao botao-pequeno', onclick: () => carregar() }, 'Tentar de novo'),
          h('button', { class: 'botao botao-pequeno botao-texto', onclick: abrirAjustes }, 'Ajustes'))))));
    return;
  }
  if (!S.dados) {
    main.replaceChildren(h('p', { class: 'vazio' }, S.carregado ? 'O notebook ainda não mandou o primeiro dados.json (ele vai no fim da próxima tarefa).' : 'Carregando…'));
    return;
  }
  const telas = { hoje: telaHoje, contas: telaContas, rotinas: telaRotinas, relatorios: telaRelatorios, fila: telaFila, aprovar: telaAprovar, sugestoes: telaSugestoes };
  main.replaceChildren(...(telas[S.aba] || telaHoje)().filter(Boolean));
  requestAnimationFrame(desenharTudo);
}

function secao(titulo, extra, ...filhos) {
  return h('section', { class: 'secao', id: `s-${titulo.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-')}` },
    h('div', { class: 'secao-cabeca' }, h('h2', null, titulo), extra), ...filhos);
}

// ---------------- Hoje
function telaHoje() {
  const d = S.dados;
  const alertas = [...(d.alertas || [])];
  for (const [id, c] of Object.entries(S.nuvem?.contas || {})) {
    if (c.erro) alertas.push({ nivel: 'aviso', texto: `A coleta da nuvem não conseguiu ler o ${nomeConta(id)}: ${c.erro}` });
  }
  const perguntas = S.sugestoes.filter((s) => s.estado === 'pergunta');
  for (const p of perguntas) alertas.push({ nivel: 'aviso', texto: `A ${ETAPAS[p.respostas?.at(-1)?.por] || 'tarefa'} respondeu a sua sugestão com uma pergunta.`, ir: 'sugestoes' });
  const esperando = paraAprovar().filter((p) => !decisaoDe(p.id)).length;
  if (esperando) alertas.push({ nivel: 'aviso', texto: esperando > 1 ? `${esperando} protótipos do laboratório esperam você aprovar ou reprovar.` : 'Um protótipo do laboratório espera você aprovar ou reprovar.', ir: 'aprovar' });
  const blocoAlertas = alertas.length
    ? h('div', { class: 'lista' }, alertas.map((a) => h('div', { class: `alerta alerta-${a.nivel === 'erro' ? 'erro' : 'aviso'}` },
      h('span', { class: 'marcador' }, icone(a.nivel === 'erro' ? 'erro' : 'aviso')),
      h('div', { class: 'quebra' }, a.texto, a.ir ? h('button', { class: 'botao botao-pequeno botao-texto', onclick: () => irPara(a.ir) }, 'Ver') : null))))
    : h('div', { class: 'cartao alerta alerta-ok' }, h('span', { class: 'marcador' }, icone('ok')), h('div', null, 'Nada pedindo atenção: as tarefas rodaram e a fila está em dia.'));

  const cartoes = S.contas.map(cartaoConta);
  const proximos = (d.fila || []).filter((x) => ms(x.quando) >= Date.now() - 2 * 3600e3).slice(0, 8);
  const decidir = (d.decidir || []).slice(0, 4);

  return [
    secao('O que pede atenção', null, blocoAlertas),
    secao('As contas', h('button', { class: 'botao botao-pequeno botao-texto', onclick: () => irPara('contas') }, 'Detalhes'),
      h('div', { class: 'grade-contas' }, cartoes)),
    secao('O dia das rotinas', h('button', { class: 'botao botao-pequeno botao-texto', onclick: () => irPara('rotinas') }, 'A semana'), linhaDoDia()),
    h('div', { class: 'duas-colunas' },
      secao('Os próximos posts', h('button', { class: 'botao botao-pequeno botao-texto', onclick: () => irPara('fila') }, 'A fila'),
        proximos.length ? h('div', { class: 'lista' }, proximos.map(itemFila)) : h('p', { class: 'vazio' }, 'Nada na fila daqui para a frente.')),
      secao('Para você decidir', null,
        decidir.length ? h('div', { class: 'lista' }, decidir.map((x) => h('div', { class: 'item' },
          h('div', { class: 'item-linha' }, chip(ETAPAS[x.de] || x.de, 'neutro', false), x.data ? h('span', { class: 'sub' }, x.data) : null,
            h('button', { class: 'botao botao-pequeno botao-texto empurra', onclick: () => abrirSugestao({ para: x.de, sobre: { tipo: 'decidir', titulo: `Para você decidir (${x.data || 'sem data'})`, trecho: x.texto.slice(0, 160) } }) }, 'Responder')),
          md(x.texto)))) : h('p', { class: 'vazio' }, 'Nenhum ponto novo nos últimos 7 dias.'))),
  ];
}
function cartaoConta(c) {
  const r = resumoConta(c);
  const cor = CONTA_COR[c.conta];
  const delta = r.segDelta == null ? null : h('span', { class: r.segDelta >= 0 ? 'delta-mais' : 'delta-menos' }, `${r.segDelta >= 0 ? '+' : ''}${num(r.segDelta)}`);
  return h('button', { class: 'cartao conta', cor, style: 'text-align:left;cursor:pointer;font:inherit;color:inherit', onclick: () => { S.conta = c.id; irPara('contas'); } },
    h('div', { class: 'conta-cabeca' }, h('span', { class: 'rede' }, REDE[c.rede]), h('span', { class: 'arroba' }, `${rotuloConta(c.conta)} · ${c.arroba}`)),
    h('div', null,
      h('div', { class: 'numero-grande' }, r.seguidores == null ? '—' : num(r.seguidores)),
      h('div', { class: 'numero-legenda' }, r.seguidores == null ? (c.rede === 'tiktok' ? 'seguidores: só pelo Studio' : 'seguidores') : 'seguidores ', delta ? ['(', delta, ' em 1 dia)'] : null)),
    h('div', { class: 'pares' },
      h('div', { class: 'par' }, h('div', { class: 'valor' }, r.views24 == null ? '—' : `+${curto(r.views24)}`), h('div', { class: 'nome' }, 'views em 24 h')),
      h('div', { class: 'par' }, h('div', { class: 'valor' }, curto(r.mediana10)), h('div', { class: 'nome' }, 'mediana (10 últimos)'))),
    r.bombando.length ? h('div', null, h('span', { class: 'chip chip-bombando' }, r.bombando.length > 1 ? `${r.bombando.length} BOMBANDO` : 'BOMBANDO'),
      h('div', { class: 'sub quebra', style: 'margin-top:4px' }, r.bombando.map((v) => v.nome || 'vídeo novo').join(', '))) : null,
    r.melhor ? h('div', { class: 'sub quebra' }, 'Melhor recente: ', h('b', null, r.melhor.nome || (r.melhor.titulo || '').slice(0, 40)), ` · ${curto(r.melhor.views)}`) : null,
  );
}

// a linha do dia: as rotinas de hoje no relógio de 24 h, com o que já rodou
function eventosDeHoje() {
  const agora = Date.now(), dia = diaSemana(agora), hoje = diaChave(agora);
  const ev = [];
  for (const r of S.dados.rotinas || []) {
    if (r.estado === 'Disabled') continue;
    for (const hr of r.horarios || []) {
      if (!hr.dias.includes(dia)) continue;
      const [hh, mm] = hr.hora.split(':').map(Number);
      const min = hh * 60 + mm;
      const t = Date.parse(`${hoje}T${hr.hora}:00-03:00`);
      ev.push({ r, min, t, hora: hr.hora, ...estadoEvento(r, t) });
    }
  }
  return ev.sort((a, b) => a.min - b.min);
}
function estadoEvento(r, t) {
  if (t > Date.now()) return { estado: 'futuro', texto: `às ${partes(t).hour}:${partes(t).minute}` };
  if (r.id === 'postar' || r.id === 'merges_postar') {
    const conta = r.id === 'postar' ? 'principal' : 'merges';
    const p = (S.dados.postagens || []).find((x) => x.conta === conta && Math.abs(ms(x.em) - t) < 40 * 60e3);
    if (!p) return { estado: Date.now() - t > 20 * 60e3 ? 'sem' : 'rodando', texto: 'sem registro do horário' };
    const resumo = (p.texto || '').split('\n').find((l) => l.trim()) || '';
    return { estado: p.codigo === 0 ? 'ok' : 'erro', texto: resumo.slice(0, 120) || (p.codigo === 0 ? 'ok' : `código ${p.codigo}`) };
  }
  const ex = (S.dados.execucoes || []).find((x) => x.etapa === r.id && Math.abs(ms(x.inicio) - t) < 4 * 3600e3 && ms(x.inicio) >= t - 15 * 60e3);
  if (ex) return { estado: ex.resultado === 'ok' ? 'ok' : 'erro', texto: `${ex.resultado}, ${Math.round(ex.minutos || 0)} min, ${dinheiro(ex.custo)}` };
  const u = ms(r.ultima);
  if (u != null && u >= t - 15 * 60e3) return { estado: CODIGOS_OK.has(r.resultado) ? 'ok' : 'erro', texto: CODIGOS_OK.has(r.resultado) ? 'rodou' : `código ${r.resultado}` };
  return { estado: Date.now() - t > 45 * 60e3 ? 'sem' : 'rodando', texto: Date.now() - t > 45 * 60e3 ? 'não rodou (notebook desligado?)' : 'rodando agora' };
}
const CODIGOS_OK = new Set([0, 267009, 267011]);
function linhaDoDia() {
  const ev = eventosDeHoje();
  const agoraMin = minutosDoDia(Date.now());
  const trilho = h('div', { class: 'dia-trilho' },
    h('div', { class: 'dia-passado', style: `width:${(agoraMin / 1440) * 100}%` }),
    h('div', { class: 'dia-agora', style: `left:${(agoraMin / 1440) * 100}%` }, h('span', null, 'agora')));
  for (const e of ev) {
    const cls = ['dia-evento', e.r.conta === 'principal' ? 'principal' : e.r.conta === 'merges' ? 'merges' : 'as-duas'];
    if (e.estado === 'futuro') cls.push('futuro');
    if (e.estado === 'erro' || e.estado === 'sem') cls.push('erro');
    const b = h('button', { class: cls.join(' '), style: `left:${(e.min / 1440) * 100}%`, cor: CONTA_COR[e.r.conta] || 'var(--ink-3)', 'aria-label': `${e.r.titulo} às ${e.hora}: ${e.texto}` });
    ligarDica(b, () => [`${e.hora} · ${e.r.titulo}`, rotuloConta(e.r.conta), e.texto]);
    trilho.append(b);
  }
  const lista = h('div', { class: 'lista' }, ev.map((e) => h('div', { class: 'item' }, h('div', { class: 'item-linha' },
    h('span', { class: 'num', style: 'font-weight:600;width:44px' }, e.hora),
    h('span', { class: 'quebra', style: 'flex:1;min-width:0' }, e.r.titulo, h('span', { class: 'sub' }, ` · ${rotuloConta(e.r.conta)}`)),
    e.estado === 'futuro' ? chip('a seguir', 'neutro', false) : e.estado === 'ok' ? chip('ok', 'ok') : e.estado === 'rodando' ? chip('rodando', 'info') : chip(e.estado === 'sem' ? 'não rodou' : 'falhou', e.estado === 'sem' ? 'aviso' : 'erro')),
    e.estado !== 'futuro' && e.texto && e.estado !== 'ok' ? h('div', { class: 'sub quebra' }, e.texto) : null)));
  return h('div', { class: 'cartao dia' },
    trilho,
    h('div', { class: 'dia-horas' }, ['00', '04', '08', '12', '16', '20', '24'].map((x) => h('span', null, `${x}h`))),
    h('div', { class: 'legenda', style: 'margin:10px 0 12px' },
      h('span', null, h('i', { cor: 'var(--principal)', style: 'background:var(--principal)' }), 'principal'),
      h('span', null, h('i', { style: 'background:var(--merges)' }), 'merges'),
      h('span', null, h('i', { style: 'background:var(--ink-2)' }), 'as duas'),
      h('span', null, h('i', { class: 'vaz' }), 'ainda vai rodar')),
    h('details', null, h('summary', { class: 'sub' }, h('span', { class: 'seta' }, '▸'), ` As ${ev.length} rotinas de hoje, uma a uma`), h('div', { style: 'margin-top:10px' }, lista)));
}

// ---------------- Contas
function telaContas() {
  const c = S.contas.find((x) => x.id === S.conta) || S.contas[0];
  if (!c) return [h('p', { class: 'vazio' }, 'Sem contas nos dados.')];
  S.conta = c.id;
  const r = resumoConta(c);
  const cor = CONTA_COR[c.conta];
  const seletor = h('div', { class: 'seletor', role: 'group', 'aria-label': 'Conta' }, S.contas.map((x) =>
    h('button', { type: 'button', 'aria-pressed': String(x.id === c.id), cor: CONTA_COR[x.conta], onclick: () => { S.conta = x.id; render(); } }, `${REDE[x.rede]} ${rotuloConta(x.conta).toLowerCase()}`)));
  const fonteNuvem = c.nuvemConta?.em ? `nuvem ${ha(c.nuvemConta.em)}` : null;
  const fonte = h('p', { class: 'sub', style: 'margin:0' }, h('a', { href: c.url, target: '_blank', rel: 'noopener' }, c.arroba), ` · ${c.fonte || ''}`, fonteNuvem ? ` · ${fonteNuvem}` : '',
    c.nuvemConta?.erro ? h('span', { class: 'erro-texto' }, ` · a nuvem falhou: ${c.nuvemConta.erro}`) : null);

  const kpis = h('div', { class: 'grade-contas' },
    kpi('Seguidores', r.seguidores == null ? '—' : num(r.seguidores), r.segDelta == null ? (r.segEm ? `em ${quando(new Date(r.segEm).toISOString())}` : (c.rede === 'tiktok' ? 'o TikTok só dá pelo Studio' : 'sem coleta ainda')) : `${r.segDelta >= 0 ? '+' : ''}${num(r.segDelta)} em 1 dia`),
    kpi('Views em 24 h', r.views24 == null ? '—' : `+${curto(r.views24)}`, 'somando os vídeos dos últimos 30 dias'),
    kpi('Em 7 dias', `${r.semana} vídeos`, `${curto(r.viewsSemana)} views até agora`),
    kpi('Mediana', curto(r.mediana10), 'views dos 10 últimos'));

  const ult = c.videos.filter((v) => !v.apagado).slice(0, 24).reverse();
  const caixaBarras = h('div', { class: 'grafico', 'data-titulo': `Views por vídeo, ${c.arroba}` });
  desenhar(() => graficoBarras(caixaBarras, ult.map((v) => ({
    chave: v.id, v: v.views || 0, cor, fraca: false,
    eixo: v.criado ? `${partes(ms(v.criado)).day}/${partes(ms(v.criado)).month}` : '',
    dica: [v.nome || (v.titulo || '').slice(0, 50) || v.id, `${num(v.views)} views`, v.criado ? `postado ${quando(v.criado)}` : '', v.bombando ? 'BOMBANDO' : ''].filter(Boolean),
  })), { meta: { v: 100000, rotulo: 'meta: 100 mil', mostrar: c.id === 'tt_principal' && Math.max(...ult.map((v) => v.views || 0)) >= 50000 } }));

  const blocos = [seletor, fonte, kpis,
    secao('Views por vídeo', h('span', { class: 'sub' }, 'os 24 últimos, do mais antigo ao mais novo'), h('div', { class: 'cartao' }, caixaBarras))];
  if (c.serieSeg.length >= 2) {
    const caixaSeg = h('div', { class: 'grafico', 'data-titulo': `Seguidores, ${c.arroba}` });
    desenhar(() => graficoLinha(caixaSeg, c.serieSeg.slice(-120), { cor, nome: 'seguidores', rotulo: curto }));
    blocos.push(secao('Seguidores', h('span', { class: 'sub' }, `${c.serieSeg.length} coletas`), h('div', { class: 'cartao' }, caixaSeg)));
  }
  blocos.push(secao('Os vídeos', h('span', { class: 'sub' }, 'toque no nome para abrir'), tabelaVideos(c)));
  return blocos;
}
function kpi(nome, valor, legenda) {
  return h('div', { class: 'cartao' }, h('div', { class: 'rotulo' }, nome), h('div', { class: 'numero-grande', style: 'margin-top:4px' }, valor), h('div', { class: 'numero-legenda' }, legenda));
}
function tabelaVideos(c) {
  const tt = c.id === 'tt_principal', yt = c.rede === 'youtube';
  const cols = [['Vídeo'], ['Postado'], ['Views'], ['24 h'], ['Curtidas'], ['Coment.']];
  if (c.rede === 'tiktok') cols.push(['Compart.'], ['Salvos']);
  if (tt) cols.push(['Ret. 3 s'], ['Ret. 30 s'], ['Até o fim'], ['Para Você'], ['Seguiram']);
  if (yt) cols.push(['Ficaram'], ['% assistida'], ['Capa (CTR)'], ['Inscritos']);
  const mostrar = S.todosVideos ? c.videos : c.videos.slice(0, 25);
  const linhas = mostrar.map((v) => {
    const st = v.studio || {};
    const g = ganho(v, 24);
    const tds = [
      h('td', { title: v.titulo || '' }, h('a', { href: v.url, target: '_blank', rel: 'noopener' }, v.nome || (v.titulo || v.id).slice(0, 34)),
        v.bombando ? [' ', h('span', { class: 'chip chip-bombando' }, 'BOMBANDO')] : null, v.apagado ? [' ', chip('apagado', 'neutro', false)] : null),
      h('td', null, v.criado ? quando(v.criado) : '—'),
      h('td', null, num(v.views)), h('td', null, g == null ? '—' : `+${curto(g)}`),
      h('td', null, num(v.curtidas)), h('td', null, num(v.comentarios)),
    ];
    if (c.rede === 'tiktok') tds.push(h('td', null, num(v.compart)), h('td', null, num(v.salvos)));
    if (tt) {
      tds.push(h('td', { class: v.ret3 == null ? '' : v.ret3 >= 70 ? 'bom' : 'ruim' }, pct(v.ret3)),
        h('td', { class: v.ret30 == null ? '' : v.ret30 >= 33 ? 'bom' : 'ruim' }, pct(v.ret30)),
        h('td', null, pct(v.ate_o_fim, 1)), h('td', null, pct(v.para_voce, 1)), h('td', null, num(v.seguidores)));
    }
    if (yt) tds.push(h('td', null, pct(st.assistiram, 1)), h('td', null, pct(st.pct_assistida, 1)), h('td', null, pct(st.capa_ctr, 1)), h('td', null, num(st.inscritos_ganhos)));
    return h('tr', null, tds);
  });
  return h('div', null,
    h('div', { class: 'tabela' }, h('table', null, h('thead', null, h('tr', null, cols.map((x) => h('th', null, x[0])))), h('tbody', null, linhas))),
    c.videos.length > 25 ? h('button', { class: 'botao botao-pequeno botao-texto', style: 'margin-top:6px', onclick: () => { S.todosVideos = !S.todosVideos; render(); } },
      S.todosVideos ? 'Mostrar só os 25 mais novos' : `Mostrar os ${c.videos.length} (30 dias)`) : null,
    tt ? h('p', { class: 'sub', style: 'margin:8px 0 0' }, 'As metas de cada vídeo: 70% ainda assistindo aos 3 s, 33% aos 30 s e 100 mil views em 24 h. Em verde, o que bateu.') : null,
    yt ? h('p', { class: 'sub', style: 'margin:8px 0 0' }, '"Ficaram" é o "assistiu x deslizou" dos Shorts e a capa é a taxa de cliques do 1º quadro, do YouTube Studio (até 48 h de atraso).') : null);
}

// ---------------- Rotinas
function telaRotinas() {
  const d = S.dados;
  const rots = (d.rotinas || []);
  const hoje = diaSemana(Date.now());
  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const semana = h('div', { class: 'cartao semana' }, h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'Rotina'), DIAS.map((x, i) => h('th', { class: i === hoje ? 'hoje' : null }, x)))),
    h('tbody', null, rots.filter((r) => r.estado !== 'Disabled').map((r) => h('tr', null,
      h('td', null, h('span', { style: 'font-weight:600' }, r.titulo), h('span', { class: 'horas' }, horasTexto(r))),
      DIAS.map((_, i) => h('td', { class: i === hoje ? 'hoje' : null }, (r.horarios || []).some((x) => x.dias.includes(i)) ? h('span', { class: 'pontinho', cor: CONTA_COR[r.conta] || 'var(--ink-3)', title: `${r.titulo}, ${DIAS[i]}` }) : null)))))));

  const cartoes = h('div', { class: 'grade' }, rots.map(cartaoRotina));

  const ex = [...(d.execucoes || [])].reverse();
  const porDia = new Map();
  for (const x of d.execucoes || []) { const k = diaChave(ms(x.inicio)); porDia.set(k, (porDia.get(k) || 0) + (x.custo || 0)); }
  const diasCusto = [...porDia.entries()].sort().slice(-14);
  const caixaCusto = h('div', { class: 'grafico', 'data-titulo': 'Custo por dia' });
  desenhar(() => graficoBarras(caixaCusto, diasCusto.map(([k, v]) => {
    const t = Date.parse(`${k}T12:00:00-03:00`); const p = partes(t);
    return { chave: k, v, eixo: `${p.day}/${p.month}`, dica: [`${p.weekday} ${p.day}/${p.month}`, dinheiro(v)] };
  }), { altura: 160, cor: 'var(--ink-3)', rotulo: (v) => `$${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}` }));

  return [
    secao('O dia de hoje', null, linhaDoDia()),
    secao('A semana', h('span', { class: 'sub' }, 'cada ponto é um dia em que a rotina roda'), semana),
    secao('As rotinas', null, cartoes),
    secao('O gasto do Claude', h('span', { class: 'sub' }, 'o que seria na API, por dia (serve para comparar)'), h('div', { class: 'cartao' }, caixaCusto)),
    secao('As últimas execuções', null, h('div', { class: 'tabela' }, h('table', null,
      h('thead', null, h('tr', null, ['Quando', 'Rotina', 'Modelo', 'Minutos', 'Custo', 'Resultado'].map((x) => h('th', null, x)))),
      h('tbody', null, ex.slice(0, 40).map((x) => h('tr', null,
        h('td', null, quando(x.inicio)), h('td', null, ETAPAS[x.etapa] || x.etapa), h('td', null, [x.modelo, x.esforco].filter(Boolean).join(' · ')),
        h('td', null, x.minutos == null ? '—' : Math.round(x.minutos)), h('td', null, dinheiro(x.custo)),
        h('td', { class: x.resultado === 'ok' ? 'bom' : 'ruim' }, x.resultado || '—'))))))),
  ];
}
function horasTexto(r) {
  const hs = [...new Set((r.horarios || []).map((x) => x.hora))];
  return hs.length ? hs.join(', ') : (r.quando || '');
}
function cartaoRotina(r) {
  const parada = r.estado === 'Disabled';
  const falhou = !parada && r.resultado != null && !CODIGOS_OK.has(r.resultado);
  const nunca = r.resultado === 267011;
  const ex = r.execucao;
  const relatorio = (S.dados.relatorios || []).find((x) => x.etapa === r.id);
  return h('div', { class: 'cartao', style: 'display:grid;gap:8px' },
    h('div', { class: 'item-linha' }, h('h3', null, r.titulo), chipConta(r.conta),
      h('span', { class: 'empurra' }, parada ? chip('parada', 'neutro', false) : falhou ? chip(`falhou (código ${r.resultado})`, 'erro') : nunca ? chip('ainda não rodou', 'neutro', false) : chip('ok', 'ok'))),
    h('div', { class: 'sub' }, r.o_que),
    h('div', { class: 'pares' },
      h('div', { class: 'par' }, h('div', { class: 'nome' }, 'Quando'), h('div', { class: 'valor', style: 'font-weight:500' }, r.quando)),
      h('div', { class: 'par' }, h('div', { class: 'nome' }, 'Quem faz'), h('div', { class: 'valor', style: 'font-weight:500' }, r.claude ? `Claude ${r.modelo || ''} (${r.skill})` : 'script, sem o Claude')),
      h('div', { class: 'par' }, h('div', { class: 'nome' }, 'Última'), h('div', { class: 'valor', style: 'font-weight:500' },
        // a execução do Claude, se foi no mesmo dia (às 15h a tarefa só confere que a das 11h já rodou)
        ex && r.ultima && diaChave(ms(ex.inicio)) === diaChave(ms(r.ultima))
          ? [quando(ex.inicio), h('span', { class: 'sub' }, ` · ${Math.round(ex.minutos || 0)} min · ${dinheiro(ex.custo)}`)]
          : r.ultima ? quando(r.ultima) : '—')),
      h('div', { class: 'par' }, h('div', { class: 'nome' }, 'Próxima'), h('div', { class: 'valor', style: 'font-weight:500' }, parada ? '—' : r.proxima ? quando(r.proxima) : '—'))),
    r.postagem ? h('div', { class: 'sub quebra' }, `Último horário (${quando(r.postagem.em)}): `, (r.postagem.texto || '').split('\n').find((l) => l.trim()) || `código ${r.postagem.codigo}`) : null,
    relatorio || r.claude ? h('div', { class: 'form-acoes' },
      relatorio ? h('button', { class: 'botao botao-pequeno', onclick: () => { S.filtroRel = r.id; S.abertos.add(relatorio.id); irPara('relatorios'); } }, 'Ver o último relatório') : null,
      r.claude && ETAPAS[r.id] ? h('button', { class: 'botao botao-pequeno botao-texto', onclick: () => abrirSugestao({ para: r.id }) }, 'Sugerir algo') : null) : null);
}

// ---------------- Relatórios
function telaRelatorios() {
  const d = S.dados;
  const filtros = ['todos', 'desempenho', 'producao', 'merges', 'tendencias', 'melhorias', 'radar'];
  const seletor = h('div', { class: 'seletor', role: 'group', 'aria-label': 'Agente' }, filtros.map((f) =>
    h('button', { type: 'button', class: 'semcor', 'aria-pressed': String(S.filtroRel === f), onclick: () => { S.filtroRel = f; render(); } }, f === 'todos' ? 'Todos' : ETAPAS[f])));
  const passa = (etapa) => S.filtroRel === 'todos' || etapa === S.filtroRel;
  const cadernos = (d.cadernos || []).filter((c) => passa(c.de));
  const rels = (d.relatorios || []).filter((r) => passa(r.etapa));
  return [
    seletor,
    cadernos.length ? secao('Os resumos que guiam as tarefas', h('span', { class: 'sub' }, 'o que cada tarefa lê antes de fazer'),
      h('div', { class: 'lista' }, cadernos.map((c) => h('details', { class: 'item', open: S.abertos.has(c.id) || null, ontoggle: (e) => { if (e.target.open) S.abertos.add(c.id); else S.abertos.delete(c.id); } },
        h('summary', null, h('div', { class: 'item-linha' }, h('span', { class: 'seta' }, '▸'), h('h3', null, c.titulo), chipConta(c.conta), h('span', { class: 'sub empurra' }, ETAPAS[c.de]))),
        h('div', { style: 'margin-top:10px;display:grid;gap:10px' }, md(c.texto, c.texto_puro),
          h('div', { class: 'form-acoes' }, h('span', { class: 'sub' }, c.arquivo),
            h('button', { class: 'botao botao-pequeno empurra', onclick: () => abrirSugestao({ para: c.de === 'producao' ? 'producao' : c.de, sobre: { tipo: 'caderno', id: c.id, titulo: c.titulo } }) }, 'Sugerir')))))))
      : null,
    secao('Os relatórios de cada tarefa', h('span', { class: 'sub' }, 'o que cada agente contou no fim'),
      rels.length ? h('div', { class: 'grade', style: 'grid-template-columns:1fr' }, rels.map(cartaoRelatorio)) : h('p', { class: 'vazio' }, 'Nenhum relatório nos últimos dias.')),
  ];
}
function cartaoRelatorio(r) {
  const aberto = S.abertos.has(r.id);
  const corpo = md(r.texto);
  if (!aberto && r.texto.length > 700) corpo.classList.add('recolhido');
  const ligadas = S.sugestoes.filter((s) => s.sobre?.tipo === 'relatorio' && s.sobre?.id === r.id);
  return h('article', { class: 'cartao relatorio', id: `rel-${r.id}` },
    h('div', { class: 'item-linha' }, h('h3', null, ETAPAS[r.etapa] || r.etapa), h('span', { class: 'sub' }, quando(r.em)), r.erro ? chip('com erro', 'aviso') : null,
      h('button', { class: 'botao botao-pequeno empurra', onclick: () => abrirSugestao({ para: r.etapa, sobre: { tipo: 'relatorio', id: r.id, titulo: `${ETAPAS[r.etapa]} de ${r.dia}` } }) }, 'Sugerir')),
    corpo,
    r.texto.length > 700 ? h('div', null, h('button', { class: 'botao botao-pequeno botao-texto', onclick: () => { if (aberto) S.abertos.delete(r.id); else S.abertos.add(r.id); render(); } }, aberto ? 'Recolher' : 'Ler tudo')) : null,
    r.erro ? h('details', null, h('summary', { class: 'sub' }, h('span', { class: 'seta' }, '▸'), ' O erro que a tarefa escreveu'), h('div', { class: 'md puro', style: 'margin-top:6px' }, r.erro)) : null,
    ligadas.length ? h('div', { class: 'respostas' }, ligadas.map((s) => h('div', { class: 'resposta' }, h('div', { class: 'quem' }, 'Sua sugestão · ', chipEstado(s)), h('div', { class: 'sub' }, s.texto)))) : null);
}

// ---------------- Fila
function telaFila() {
  const fila = S.dados.fila || [];
  const corte = Date.now() - 2 * 3600e3;
  const blocos = [];
  for (const conta of ['principal', 'merges']) {
    const itens = fila.filter((x) => x.conta === conta);
    const futuros = itens.filter((x) => ms(x.quando) >= corte);
    const passados = itens.filter((x) => ms(x.quando) < corte).reverse();
    blocos.push(secao(conta === 'principal' ? 'Conta principal (bolinha)' : 'Conta dos merges', chipConta(conta, conta === 'principal' ? '10h, 16h e 22h' : '08h, 14h e 20h'),
      futuros.length ? h('div', { class: 'lista' }, futuros.map(itemFila)) : h('p', { class: 'vazio' }, 'Nada na fila daqui para a frente.'),
      passados.length ? h('details', null, h('summary', { class: 'sub' }, h('span', { class: 'seta' }, '▸'), ` Os ${passados.length} dos últimos dias`),
        h('div', { class: 'lista', style: 'margin-top:8px' }, passados.map(itemFila))) : null));
  }
  return [h('div', { class: 'duas-colunas' }, blocos)];
}
function estadoPost(postado, agendado, quando_) {
  if (postado) return chip('postado', 'ok');
  if (agendado) return chip('agendado', 'info');
  return ms(quando_) < Date.now() ? chip('não saiu', 'aviso') : chip('a agendar', 'neutro', false);
}
function itemFila(x) {
  return h('div', { class: 'item' },
    h('div', { class: 'item-linha' }, h('span', { class: 'num', style: 'font-weight:600' }, quando(x.quando)), x.conta === 'merges' ? chipConta('merges') : null),
    h('div', { class: 'quebra', style: 'font-weight:600' }, x.nome),
    h('div', { class: 'item-linha' }, h('span', { class: 'sub' }, 'TikTok'), estadoPost(x.postado, x.agendado, x.quando), h('span', { class: 'sub' }, 'YouTube'), estadoPost(x.postado_youtube, x.agendado_youtube, x.quando)),
    x.porque || x.tema ? h('details', null, h('summary', { class: 'sub' }, h('span', { class: 'seta' }, '▸'), ' Por que este vídeo'),
      h('div', { class: 'sub quebra', style: 'margin-top:6px' }, x.tema ? `Tema: ${x.tema}. ` : '', x.porque || ''),
      x.inspiracao?.url ? h('div', { style: 'margin-top:6px' }, h('a', { href: x.inspiracao.url, target: '_blank', rel: 'noopener' }, `A referência: ${x.inspiracao.titulo || x.inspiracao.url}`), x.inspiracao.views ? h('span', { class: 'sub' }, ` (${curto(x.inspiracao.views)})`) : null) : null) : null);
}

// ---------------- Aprovar (o laboratório, 29/11/2026)
const ORIGEM_LAB = { referencias: 'das referências', inventado: 'inventado por nós' };
const CANAL_LAB = { chef: 'Chef of Physics', studio: 'Studio Code' };
/* o vídeo do protótipo (25/12/2026): baixa pela API só quando ele toca, e fica guardado enquanto a página está aberta */
function caixaVideo(p) {
  const caixa = h('div', { style: 'display:grid;gap:8px' });
  const mostrar = (url) => {
    const v = h('video', { src: url, controls: true, playsinline: true, loop: true, style: 'width:100%;max-height:78vh;border-radius:8px;background:#000' });
    v.setAttribute('playsinline', '');
    caixa.replaceChildren(v);
    return v;
  };
  if (S.videos[p.id]) { mostrar(S.videos[p.id]); return caixa; }
  const botao = h('button', { class: 'botao botao-principal', style: 'width:100%' }, `▶ Ver o vídeo${p.video_mb ? ` (${String(p.video_mb).replace('.', ',')} MB)` : ''}`);
  const erro = h('p', { class: 'erro-texto', style: 'margin:0', hidden: true });
  botao.addEventListener('click', async () => {
    botao.disabled = true; botao.textContent = 'Baixando…'; erro.hidden = true;
    try {
      const r = await gh(`/repos/${S.cfg.repo}/contents/${p.video_painel}?ref=main`, { aceita: 'application/vnd.github.raw+json' });
      S.videos[p.id] = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'video/mp4' }));
      mostrar(S.videos[p.id]).play().catch(() => {});
    } catch {
      erro.textContent = 'O vídeo ainda não chegou ao GitHub (vai no próximo commit do notebook).'; erro.hidden = false;
      botao.disabled = false; botao.textContent = '▶ Tentar de novo';
    }
  });
  caixa.append(botao, erro);
  return caixa;
}
function paraAprovar() { return (S.dados?.laboratorio || []).filter((p) => p.estado === 'para aprovar'); }
function decisaoDe(id) { return S.aprovacoes.find((a) => a.id === id) || null; }
function telaAprovar() {
  const lab = S.dados.laboratorio || [];
  const pendentes = lab.filter((p) => p.estado === 'para aprovar');
  const decididos = lab.filter((p) => p.estado !== 'para aprovar').sort((a, b) => (b.decisao?.quando || '').localeCompare(a.decisao?.quando || ''));
  return [
    secao('Para aprovar', null,
      h('p', { class: 'sub', style: 'margin:0' }, 'Os protótipos do laboratório (a /melhorias, quarta e sábado). O aprovado entra em teste numa das explorações do dia (até 3 vídeos) e a desempenho julga; o reprovado não volta. O comentário vai junto, como as suas palavras. Toque em "Ver o vídeo" para assistir aqui mesmo.'),
      pendentes.length ? h('div', { class: 'lista' }, pendentes.map(cartaoPrototipo)) : h('p', { class: 'vazio' }, 'Nada esperando você agora.')),
    decididos.length ? secao('Já decididos', null, h('div', { class: 'lista' }, decididos.map(cartaoPrototipo))) : null,
  ];
}
function cartaoPrototipo(p) {
  const dec = decisaoDe(p.id);
  const feito = p.estado !== 'para aprovar';
  const img = h('img', { alt: `Os quadros do protótipo ${p.titulo}`, style: 'width:100%;border-radius:8px;background:#000;min-height:80px;cursor:zoom-in', loading: 'lazy' });
  if (p.previa) carregarPrevia(p, img);
  img.addEventListener('click', () => { if (img.src) window.open(img.src, '_blank'); });
  const txt = h('textarea', { placeholder: 'Comentário (opcional): o que mudar, onde usar, por que não…', style: 'min-height:70px' });
  const erro = h('p', { class: 'erro-texto', style: 'margin:0', hidden: true });
  const botoes = () => h('div', { class: 'form-acoes' },
    h('button', { class: 'botao botao-principal botao-pequeno', onclick: (e) => decidirPrototipo(p, 'aprovado', txt.value, e.target, erro) }, 'Aprovar'),
    h('button', { class: 'botao botao-pequeno', onclick: (e) => decidirPrototipo(p, 'reprovado', txt.value, e.target, erro) }, 'Reprovar'));
  let rodape;
  if (feito) {
    const d = p.decisao || {};
    rodape = h('div', { class: 'item-linha' }, chip(d.decisao === 'aprovado' ? 'Aprovado' : 'Reprovado', d.decisao === 'aprovado' ? 'ok' : 'erro'),
      h('span', { class: 'sub' }, quando(d.quando)), d.comentario ? h('span', { class: 'sub quebra' }, `"${d.comentario}"`) : null,
      d.decisao === 'aprovado' && p.teste ? h('span', { class: 'sub' }, `· em teste: ${p.teste}`) : null);
  } else if (dec) {
    rodape = h('div', { class: 'form' },
      h('div', { class: 'item-linha' }, chip(dec.decisao === 'aprovado' ? 'Você aprovou' : 'Você reprovou', dec.decisao === 'aprovado' ? 'ok' : 'erro'),
        h('span', { class: 'sub' }, `${quando(dec.quando)} · a próxima tarefa do notebook aplica`)),
      dec.comentario ? h('div', { class: 'sub quebra' }, `"${dec.comentario}"`) : null,
      h('details', null, h('summary', { class: 'sub' }, h('span', { class: 'seta' }, '▸'), ' Mudar a decisão'), h('div', { class: 'form', style: 'margin-top:8px' }, txt, erro, botoes())));
  } else {
    rodape = h('div', { class: 'form' }, txt, erro, botoes());
  }
  return h('div', { class: 'item' },
    h('div', { class: 'item-linha' }, chip(CANAL_LAB[p.canal] || CANAL_LAB.chef, p.canal === 'studio' ? 'info' : 'ok', false), chip(ORIGEM_LAB[p.origem] || p.origem, 'neutro', false),
      p.drive?.n ? h('span', { class: 'sub' }, `Drive ${p.drive.n}`) : null, p.duracao ? h('span', { class: 'sub' }, `${String(p.duracao).replace('.', ',')} s`) : null,
      h('span', { class: 'sub empurra' }, quando(p.criado, { semHora: true }))),
    h('div', { class: 'quebra', style: 'font-weight:600' }, p.titulo),
    h('div', { class: 'quebra' }, p.o_que_muda),
    p.fonte ? h('div', { class: 'sub quebra' }, `De onde veio: ${p.fonte}`) : null,
    p.video_painel ? caixaVideo(p) : null,
    p.previa ? (p.video_painel ? h('details', null, h('summary', { class: 'sub' }, h('span', { class: 'seta' }, '▸'), ' Os quadros'), h('div', { style: 'margin-top:8px' }, img)) : img) : null,
    p.drive?.arquivo ? h('div', { class: 'sub quebra' }, `O vídeo: Drive, ${p.drive.arquivo}`) : null,
    rodape);
}
async function carregarPrevia(p, img) {
  if (S.previas[p.id]) { img.src = S.previas[p.id]; return; }
  try {
    const r = await gh(`/repos/${S.cfg.repo}/contents/${p.previa}?ref=main`, { aceita: 'application/vnd.github.raw+json' });
    S.previas[p.id] = URL.createObjectURL(await r.blob());
    img.src = S.previas[p.id];
  } catch { img.alt = 'A prévia ainda não chegou ao GitHub (vai no próximo commit do notebook).'; }
}
async function decidirPrototipo(p, decisao, comentario, botao, erro) {
  botao.disabled = true;
  erro.hidden = true;
  const corpo = { id: p.id, decisao, comentario: (comentario || '').trim(), quando: isoBrasilia(new Date()), de: 'painel' };
  try {
    let sha = decisaoDe(p.id)?._sha;
    try { const r0 = await gh(`/repos/${S.cfg.repo}/contents/${DIR}/aprovacoes/${p.id}.json?ref=main`); sha = (await r0.json()).sha; } catch { /* ainda não existe */ }
    const r = await gh(`/repos/${S.cfg.repo}/contents/${DIR}/aprovacoes/${p.id}.json`, {
      metodo: 'PUT',
      corpo: { message: `${decisao === 'aprovado' ? 'Aprovado' : 'Reprovado'} no painel: ${p.titulo}`, content: base64(`${JSON.stringify(corpo, null, 1)}\n`), branch: 'main', ...(sha ? { sha } : {}) },
    });
    const j = await r.json();
    S.aprovacoes = [...S.aprovacoes.filter((a) => a.id !== p.id), { ...corpo, _sha: j?.content?.sha, _arquivo: `${DIR}/aprovacoes/${p.id}.json` }];
    avisar(decisao === 'aprovado' ? 'Aprovado: entra em teste nas próximas produções' : 'Reprovado: não volta');
    render();
  } catch (err) {
    erro.textContent = mensagemErroGravar(err); erro.hidden = false; botao.disabled = false;
  }
}

// ---------------- Sugestões
function chipEstado(s) {
  const [t, tipo] = ESTADO_SUG[s.estado] || [s.estado, 'neutro'];
  return chip(t, tipo, tipo !== 'neutro');
}
function telaSugestoes() {
  const ordem = { pergunta: 0, aberta: 1, feita: 2, anotada: 3, recusada: 4, arquivada: 5 };
  const lista = [...S.sugestoes].sort((a, b) => (ordem[a.estado] ?? 9) - (ordem[b.estado] ?? 9) || (b.criada || '').localeCompare(a.criada || ''));
  const ativas = lista.filter((s) => s.estado !== 'arquivada');
  const arquivadas = lista.filter((s) => s.estado === 'arquivada');
  return [
    secao('As sugestões', h('button', { class: 'botao botao-principal botao-pequeno', onclick: () => abrirSugestao({}) }, 'Nova sugestão'),
      h('p', { class: 'sub', style: 'margin:0' }, 'Cada sugestão vai para a tarefa escolhida, que lê na próxima vez que rodar, faz o que der e responde aqui. As gerais, a desempenho atende às 10:17.'),
      ativas.length ? h('div', { class: 'lista' }, ativas.map(itemSugestao)) : h('p', { class: 'vazio' }, 'Nenhuma sugestão ainda. Toque em "Nova sugestão" ou em "Sugerir" num relatório.')),
    arquivadas.length ? h('details', null, h('summary', { class: 'sub' }, h('span', { class: 'seta' }, '▸'), ` ${arquivadas.length} arquivadas`), h('div', { class: 'lista', style: 'margin-top:8px' }, arquivadas.map(itemSugestao))) : null,
  ];
}
function itemSugestao(s) {
  return h('div', { class: 'item' },
    h('div', { class: 'item-linha' }, chipEstado(s), h('span', { class: 'sub' }, `para ${ETAPAS[s.para] || s.para} · ${quando(s.criada)}`)),
    s.sobre?.titulo ? h('div', { class: 'sub' }, `Sobre: ${s.sobre.titulo}`) : null,
    h('div', { class: 'quebra', style: 'white-space:pre-wrap' }, s.texto),
    s.respostas?.length ? h('div', { class: 'respostas' }, s.respostas.map((r) => h('div', { class: 'resposta' },
      h('div', { class: 'quem' }, r.por === 'voce' ? 'Você' : (ETAPAS[r.por] || r.por), h('span', { class: 'sub' }, ` · ${quando(r.em)}`)),
      h('div', { class: 'quebra', style: 'white-space:pre-wrap;font-size:14px' }, r.texto)))) : null,
    h('div', { class: 'form-acoes' },
      h('button', { class: 'botao botao-pequeno', onclick: () => abrirResposta(s) }, 'Responder'),
      s.estado === 'arquivada'
        ? h('button', { class: 'botao botao-pequeno botao-texto', onclick: () => mudarEstado(s, 'aberta') }, 'Reabrir')
        : h('button', { class: 'botao botao-pequeno botao-texto', onclick: () => mudarEstado(s, 'arquivada') }, 'Arquivar')));
}

// ------------------------------------------------------------------ as janelas (sugestão, resposta, ajustes)
function modal(titulo, corpo, acoes) {
  const fundo = h('div', { class: 'fundo-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': titulo });
  const fechar = () => { fundo.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') fechar(); };
  document.addEventListener('keydown', esc);
  fundo.addEventListener('click', (e) => { if (e.target === fundo) fechar(); });
  fundo.append(h('div', { class: 'modal' }, h('h2', null, titulo), corpo, h('div', { class: 'form-acoes' }, acoes(fechar))));
  document.body.append(fundo);
  setTimeout(() => fundo.querySelector('textarea, input, select')?.focus(), 30);
  return fechar;
}
function abrirSugestao({ para = 'geral', sobre = null }) {
  const sel = h('select', { id: 'sug-para' }, Object.keys(ETAPAS).map((k) => h('option', { value: k, selected: k === para || null }, `${ETAPAS[k]}: ${PARA_TEXTO[k]}`)));
  const txt = h('textarea', { id: 'sug-texto', placeholder: 'Ex.: no vídeo das 16h, use uma música mais conhecida. Ou: pare de usar o meme X.' });
  const erro = h('p', { class: 'erro-texto', style: 'margin:0', hidden: true });
  const corpo = h('div', { class: 'form' },
    sobre?.titulo ? h('div', { class: 'sub' }, `Sobre: ${sobre.titulo}`) : null,
    h('div', { class: 'campo' }, h('label', { for: 'sug-para' }, 'Para quem'), sel),
    h('div', { class: 'campo' }, h('label', { for: 'sug-texto' }, 'A sugestão'), txt), erro);
  modal('Nova sugestão', corpo, (fechar) => [
    h('button', { class: 'botao botao-principal', onclick: async (e) => {
      const texto = txt.value.trim();
      if (!texto) { erro.textContent = 'Escreva a sugestão antes de enviar.'; erro.hidden = false; return; }
      e.target.disabled = true; e.target.textContent = 'Enviando…';
      const agora = new Date();
      const id = `${diaChave(agora).replace(/-/g, '')}-${partes(agora).hour}${partes(agora).minute}${String(agora.getSeconds()).padStart(2, '0')}-${Math.random().toString(36).slice(2, 6)}`;
      const sug = { id, criada: isoBrasilia(agora), de: 'painel', para: sel.value, sobre, texto, estado: 'aberta', respostas: [] };
      try {
        const salva = await gravarSugestao(sug, `Sugestão do painel para ${ETAPAS[sel.value]}`);
        S.sugestoes.push(salva);
        fechar(); avisar(`Enviada para ${ETAPAS[sel.value]}`); render();
      } catch (err) {
        erro.textContent = err instanceof ErroGH && err.status === 403 ? 'A chave não pode gravar: ela precisa da permissão "Contents: Read and write".' : 'Não consegui enviar. Confira a internet e tente de novo.';
        erro.hidden = false; e.target.disabled = false; e.target.textContent = 'Enviar';
      }
    } }, 'Enviar'),
    h('button', { class: 'botao', onclick: fechar }, 'Cancelar')]);
}
function abrirResposta(s) {
  const txt = h('textarea', { id: 'resp-texto', placeholder: 'A sua resposta ou um complemento' });
  const erro = h('p', { class: 'erro-texto', style: 'margin:0', hidden: true });
  modal('Responder', h('div', { class: 'form' }, h('div', { class: 'sub quebra' }, s.texto), h('div', { class: 'campo' }, h('label', { for: 'resp-texto' }, 'Resposta'), txt), erro), (fechar) => [
    h('button', { class: 'botao botao-principal', onclick: async (e) => {
      const texto = txt.value.trim();
      if (!texto) { erro.textContent = 'Escreva a resposta antes de enviar.'; erro.hidden = false; return; }
      e.target.disabled = true;
      try {
        await salvarMudanca(s, (x) => { x.respostas = [...(x.respostas || []), { em: isoBrasilia(new Date()), por: 'voce', texto }]; x.estado = 'aberta'; }, 'Resposta no painel');
        fechar(); avisar('Resposta enviada: a tarefa lê na próxima vez'); render();
      } catch (err) { erro.textContent = mensagemErroGravar(err); erro.hidden = false; e.target.disabled = false; }
    } }, 'Enviar'),
    h('button', { class: 'botao', onclick: fechar }, 'Cancelar')]);
}
async function mudarEstado(s, estado) {
  try { await salvarMudanca(s, (x) => { x.estado = estado; }, `Sugestão ${estado} no painel`); avisar(estado === 'arquivada' ? 'Arquivada' : 'Reaberta'); render(); }
  catch (err) { avisar(mensagemErroGravar(err), 6000); }
}
async function salvarMudanca(s, muda, mensagem) {
  let atual = s;
  try {                                                   // relê antes, para não apagar uma resposta da tarefa
    const r = await gh(`/repos/${S.cfg.repo}/contents/${s._arquivo}?ref=main`);
    const j = await r.json();
    atual = { ...JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(j.content.replace(/\n/g, '')), (c) => c.charCodeAt(0)))), _sha: j.sha, _arquivo: s._arquivo };
  } catch { /* fica com o que está na tela */ }
  const nova = JSON.parse(JSON.stringify(atual));
  nova._sha = atual._sha; nova._arquivo = atual._arquivo;
  muda(nova);
  const salva = await gravarSugestao(nova, mensagem);
  S.sugestoes = S.sugestoes.map((x) => (x.id === salva.id ? salva : x));
}
function mensagemErroGravar(err) {
  if (err instanceof ErroGH && err.status === 409) return 'A sugestão mudou enquanto você escrevia (a tarefa respondeu). Recarregue e tente de novo.';
  if (err instanceof ErroGH && err.status === 403) return 'A chave não pode gravar: ela precisa da permissão "Contents: Read and write".';
  return 'Não consegui gravar. Confira a internet e tente de novo.';
}
function isoBrasilia(d) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d);
  const g = Object.fromEntries(p.map((x) => [x.type, x.value]));
  return `${g.year}-${g.month}-${g.day}T${g.hour === '24' ? '00' : g.hour}:${g.minute}:${g.second}-03:00`;
}

function abrirAjustes() {
  const repo = h('input', { id: 'aj-repo', value: S.cfg?.repo || REPO_PADRAO, autocomplete: 'off', spellcheck: 'false' });
  const tok = h('input', { id: 'aj-token', type: 'password', placeholder: 'deixe em branco para manter a de agora', autocomplete: 'off' });
  modal('Ajustes', h('div', { class: 'form' },
    h('div', { class: 'campo' }, h('label', { for: 'aj-repo' }, 'Repositório dos dados'), repo),
    h('div', { class: 'campo' }, h('label', { for: 'aj-token' }, 'Chave do GitHub'), tok),
    h('p', { class: 'sub', style: 'margin:0' }, 'A chave fica só neste aparelho. ', h('a', { href: 'https://github.com/settings/personal-access-tokens', target: '_blank', rel: 'noopener' }, 'As suas chaves no GitHub'),
      ' · ', h('a', { href: `https://github.com/${S.cfg?.repo || REPO_PADRAO}/actions/workflows/${WORKFLOW}`, target: '_blank', rel: 'noopener' }, 'As coletas na nuvem'))), (fechar) => [
    h('button', { class: 'botao botao-principal', onclick: () => { S.cfg = { repo: repo.value.trim() || REPO_PADRAO, token: tok.value.trim() || S.cfg.token }; gravarCfg(S.cfg); fechar(); carregar(); } }, 'Salvar'),
    h('button', { class: 'botao', onclick: fechar }, 'Cancelar'),
    h('button', { class: 'botao botao-texto', style: 'margin-left:auto', onclick: () => { gravarCfg(null); S.cfg = null; S.dados = null; fechar(); render(); } }, 'Sair deste aparelho')]);
}

function telaEntrar() {
  const tok = h('input', { id: 'en-token', type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: 'false' });
  const repo = h('input', { id: 'en-repo', value: REPO_PADRAO, autocomplete: 'off', spellcheck: 'false' });
  const erro = h('p', { class: 'erro-texto', style: 'margin:0', hidden: true });
  const entrar = async (e) => {
    e.preventDefault();
    const token = tok.value.trim();
    if (!token) { erro.textContent = 'Cole a chave antes de entrar.'; erro.hidden = false; return; }
    S.cfg = { token, repo: repo.value.trim() || REPO_PADRAO };
    try {
      await gh(`/repos/${S.cfg.repo}`);
    } catch (err) {
      S.cfg = null;
      erro.textContent = err instanceof ErroGH && err.status === 401 ? 'O GitHub não aceitou essa chave. Confira se copiou inteira.'
        : err instanceof ErroGH && err.status === 404 ? 'A chave não enxerga esse repositório: no GitHub, dê a ela acesso ao repositório dos dados.'
          : 'Não consegui falar com o GitHub. Confira a internet.';
      erro.hidden = false;
      return;
    }
    gravarCfg(S.cfg);
    render();
    carregar();
  };
  return [h('section', { class: 'secao', style: 'max-width:620px' },
    h('div', { class: 'marca', style: 'margin-bottom:4px' }, $('.bola').cloneNode(true), h('span', { class: 'marca-nome' }, 'Painel')),
    h('div', { class: 'cartao form' },
      h('h2', null, 'Entrar neste aparelho'),
      h('p', { style: 'margin:0' }, 'O painel lê os dados do repositório privado com uma chave do GitHub que fica guardada só neste aparelho. Ela se cria uma vez:'),
      h('ol', { class: 'passos' },
        h('li', null, 'Abra ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'github.com/settings/personal-access-tokens/new'), ' (logado na conta dona do repositório).'),
        h('li', null, 'Nome: "painel do celular". Validade: a maior que der (366 dias).'),
        h('li', null, 'Repository access: "Only select repositories" e escolha o ', h('b', null, 'dopamineorbit'), '.'),
        h('li', null, 'Permissions, Repository: ', h('b', null, 'Contents'), ' em "Read and write" e ', h('b', null, 'Actions'), ' em "Read and write" (o "Metadata" vem sozinho).'),
        h('li', null, 'Toque em "Generate token", copie a chave (começa com github_pat_) e cole aqui.')),
      h('form', { class: 'form', onsubmit: entrar },
        h('div', { class: 'campo' }, h('label', { for: 'en-token' }, 'Chave do GitHub'), tok),
        h('details', null, h('summary', { class: 'sub' }, h('span', { class: 'seta' }, '▸'), ' Outro repositório'), h('div', { class: 'campo', style: 'margin-top:8px' }, h('label', { for: 'en-repo' }, 'Repositório'), repo)),
        erro,
        h('div', { class: 'form-acoes' }, h('button', { class: 'botao botao-principal', type: 'submit' }, 'Entrar')))))];
}

// ------------------------------------------------------------------ navegação e início
function irPara(aba) {
  if (location.hash !== `#${aba}`) location.hash = aba; else { S.aba = aba; render(); }
  window.scrollTo({ top: 0 });
}
function lerHash() {
  const a = location.hash.replace('#', '');
  S.aba = ['hoje', 'contas', 'rotinas', 'relatorios', 'fila', 'aprovar', 'sugestoes'].includes(a) ? a : 'hoje';
}
window.addEventListener('hashchange', () => { lerHash(); render(); window.scrollTo({ top: 0 }); });
let largura = window.innerWidth, timerLargura = null;
window.addEventListener('resize', () => {
  if (Math.abs(window.innerWidth - largura) < 20) return;
  largura = window.innerWidth;
  clearTimeout(timerLargura);
  timerLargura = setTimeout(desenharTudo, 150);
});
document.addEventListener('pointerdown', esconderDica);
window.addEventListener('scroll', esconderDica, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.cfg && S.carregado && Date.now() - ms(S.carregado) > 10 * 60e3) carregar({ silencioso: true });
});
$('#atualizar').addEventListener('click', atualizarMetricas);
$('#recarregar').addEventListener('click', () => carregar());
$('#ajustes').addEventListener('click', abrirAjustes);
setInterval(() => { if (S.dados) renderFrescor(); }, 60e3);

S.cfg = lerCfg();
lerHash();
render();
if (S.cfg) carregar({ silencioso: true });
