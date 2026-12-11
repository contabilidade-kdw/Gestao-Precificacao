import React, { useEffect, useState } from 'react';
import {
  BadgeDollarSign, CircleDollarSign, CircleHelp, Clock3, Download, FileText,
  Pencil, Plus, TrendingUp, Trash2, Upload, X,
} from 'lucide-react';
import {
  collection, deleteIndirectExpense, doc, saveIndirectExpense, saveRateioParameters,
  serverTimestamp, setDoc, updateDoc, writeBatch,
} from './data.js';
import { db } from './supabase.js';
import { parseDreFile } from './dreImport.js';
import { loadDreAttachment, removeDreAttachment, saveDreAttachment } from './dreAttachments.js';
import { calculateRateioIndireto } from './rateioIndireto.js';

const money = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
const categories = [
  'Estrutura/Aluguel', 'Folha/Pró-labore', 'Utilidades',
  'Manutenção/Consumo', 'Administrativo', 'Outros',
];
const commonExpenses = [
  { description: 'Aluguel', category: 'Estrutura/Aluguel' },
  { description: 'Energia Elétrica', category: 'Utilidades' },
  { description: 'Salários Produção', category: 'Folha/Pró-labore' },
  { description: 'Pró-labore', category: 'Folha/Pró-labore' },
  { description: 'Materiais de Consumo', category: 'Manutenção/Consumo' },
  { description: 'Softwares/Contabilidade', category: 'Administrativo' },
];
const inferCategory = (name = '') => {
  const normalized = name.toLocaleLowerCase('pt-BR');
  if (normalized.includes('aluguel') || normalized.includes('locação')) return 'Estrutura/Aluguel';
  if (normalized.includes('salário') || normalized.includes('salario') || normalized.includes('pró-labore') || normalized.includes('pro-labore')) return 'Folha/Pró-labore';
  if (normalized.includes('energia') || normalized.includes('água') || normalized.includes('agua') || normalized.includes('telefone') || normalized.includes('internet')) return 'Utilidades';
  if (normalized.includes('manutenção') || normalized.includes('manutencao') || normalized.includes('consumo')) return 'Manutenção/Consumo';
  return 'Administrativo';
};
const dateLabel = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('pt-BR') : '—';
};
const emptyExpense = () => ({
  description: '',
  category: 'Administrativo',
  amount: '',
  includedInAllocation: true,
});

function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function ExpenseModal({ expense, onClose, onSave, saving }) {
  const [draft, setDraft] = useState(() => expense ? {
    description: expense.description || expense.name || '',
    category: expense.category || 'Administrativo',
    amount: String(expense.amount ?? ''),
    includedInAllocation: expense.includedInAllocation === true,
  } : emptyExpense());
  function update(key, value) {
    setDraft((current) => ({ ...current, [key]: value }));
  }
  function applySuggestion(suggestion) {
    setDraft((current) => ({ ...current, ...suggestion }));
  }
  function submit(event) {
    event.preventDefault();
    onSave({ ...draft, amount: Number(draft.amount) });
  }
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
    <section className="modal"><header><h2>{expense ? 'Editar despesa' : 'Adicionar despesa indireta'}</h2><button className="icon-button" onClick={onClose} aria-label="Fechar" disabled={saving}><X size={19} /></button></header>
      <form className="modal-form" onSubmit={submit}>
        {!expense && <div className="expense-suggestions"><span>Sugestões rápidas</span>{commonExpenses.map((item) => <button type="button" className="secondary-button" key={item.description} onClick={() => applySuggestion(item)}>{item.description}</button>)}</div>}
        <Field label="Descrição"><input autoFocus value={draft.description} onChange={(event) => update('description', event.currentTarget.value)} maxLength={160} required /></Field>
        <Field label="Categoria"><select value={draft.category} onChange={(event) => update('category', event.currentTarget.value)}>{categories.map((category) => <option value={category} key={category}>{category}</option>)}</select></Field>
        <Field label="Valor mensal (R$)"><input type="number" min="0.01" step="0.01" value={draft.amount} onChange={(event) => update('amount', event.currentTarget.value)} required /></Field>
        <label className="check-label"><input type="checkbox" checked={draft.includedInAllocation} onChange={(event) => update('includedInAllocation', event.currentTarget.checked)} /> Incluir no rateio</label>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={saving}>Cancelar</button><button className="primary-button" disabled={saving}><Plus size={15} />{saving ? 'Salvando…' : expense ? 'Salvar alterações' : 'Salvar despesa'}</button></div>
      </form>
    </section>
  </div>;
}

export default function DreExpensesPage({
  dreReports, activeDreReport, activeDreReportId, onRun, onIndirectExpenseSaved,
  onIndirectExpenseDeleted, user, rateio, rateioParameters,
}) {
  const [activeTab, setActiveTab] = useState('expenses');
  const [pendingImport, setPendingImport] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [importSaving, setImportSaving] = useState(false);
  const [importError, setImportError] = useState('');
  const [expenseModal, setExpenseModal] = useState(null);
  const [expenseSaving, setExpenseSaving] = useState(false);
  const [parametersSaving, setParametersSaving] = useState(false);
  const [parametersDraft, setParametersDraft] = useState({
    productiveHours: String(rateioParameters.productiveHours),
    monthlyRevenue: String(rateioParameters.monthlyRevenue),
    method: rateioParameters.method,
  });
  const rateioPreview = calculateRateioIndireto({
    expenses: rateio.expenses,
    activeDreReport,
    parameters: {
      productiveHours: Number(parametersDraft.productiveHours),
      monthlyRevenue: Number(parametersDraft.monthlyRevenue),
      method: parametersDraft.method,
    },
  });

  useEffect(() => {
    setParametersDraft({
      productiveHours: String(rateioParameters.productiveHours),
      monthlyRevenue: String(rateioParameters.monthlyRevenue),
      method: rateioParameters.method,
    });
  }, [rateioParameters.productiveHours, rateioParameters.monthlyRevenue, rateioParameters.method]);

  function updateParametersDraft(key, value) {
    setParametersDraft((current) => ({ ...current, [key]: value }));
  }

  async function inspectFile(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setImportError('');
    setPendingImport(null);
    setParsing(true);
    try {
      const parsed = await parseDreFile(file);
      setPendingImport({
        file,
        ...parsed,
        accounts: parsed.accounts.map((account) => ({
          ...account,
          category: account.category || inferCategory(account.name),
        })),
      });
    } catch (issue) {
      setImportError(issue.message || 'Não foi possível ler o arquivo DRE.');
    } finally {
      setParsing(false);
      input.value = '';
    }
  }

  async function importReport() {
    if (!pendingImport || importSaving) return;
    setImportSaving(true);
    const reportRef = doc(collection(db, 'dreReports'));
    let attachmentSaved = false;
    let attachmentPath = '';
    const succeeded = await onRun(async () => {
      try {
        attachmentPath = await saveDreAttachment(reportRef.id, user.uid, pendingImport.file);
        attachmentSaved = true;
        const report = {
          attachmentName: pendingImport.file.name,
          attachmentType: pendingImport.file.type || (pendingImport.file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/csv'),
          attachmentSize: pendingImport.file.size,
          attachmentPath,
          months: pendingImport.months,
          periodStart: pendingImport.months[0],
          periodEnd: pendingImport.months[pendingImport.months.length - 1],
          accounts: pendingImport.accounts,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        };
        const batch = writeBatch(db);
        batch.set(reportRef, report);
        batch.set(doc(db, 'dreSettings', 'active'), { reportId: reportRef.id });
        await batch.commit();
        setPendingImport(null);
        setImportError('');
      } catch (issue) {
        if (attachmentSaved) {
          try {
            await removeDreAttachment({ id: reportRef.id, attachmentPath });
          } catch (cleanupIssue) {
            throw new Error(`${issue.message} O relatório não foi registrado e a limpeza do arquivo original também falhou: ${cleanupIssue.message}`);
          }
        }
        throw issue;
      }
    }, undefined, {
      action: 'import',
      entity: 'dre',
      entityId: reportRef.id,
      sourceScreen: 'despesas',
      summary: `Importou o DRE ${pendingImport.file.name} (${pendingImport.months[0]} a ${pendingImport.months[pendingImport.months.length - 1]}).`,
    });
    if (succeeded) setActiveTab('history');
    setImportSaving(false);
  }

  async function toggleActiveReport(report) {
    const reportId = report.id === activeDreReportId ? '' : report.id;
    await onRun(() => setDoc(doc(db, 'dreSettings', 'active'), { reportId }), undefined, {
      action: 'select',
      entity: 'dre',
      entityId: report.id,
      sourceScreen: 'despesas',
      summary: reportId ? `Ativou o DRE ${report.attachmentName} para rateio.` : `Desativou o DRE ${report.attachmentName} para rateio.`,
    });
  }

  async function updateDreAccount(account, patch, summary) {
    if (!activeDreReport) return;
    const accounts = activeDreReport.accounts.map((item) => item.code === account.code ? { ...item, ...patch } : item);
    await onRun(() => updateDoc(doc(db, 'dreReports', activeDreReport.id), { accounts }), undefined, {
      action: 'update',
      entity: 'dre',
      entityId: activeDreReport.id,
      sourceScreen: 'despesas',
      summary,
    });
  }

  async function saveParameters(event) {
    event.preventDefault();
    const parameters = {
      productiveHours: Number(parametersDraft.productiveHours),
      monthlyRevenue: Number(parametersDraft.monthlyRevenue),
      method: parametersDraft.method,
    };
    setParametersSaving(true);
    const succeeded = await onRun(() => saveRateioParameters(parameters, user.uid), undefined, {
      action: 'update',
      entity: 'rateio_parameters',
      sourceScreen: 'despesas',
      summary: 'Atualizou os parâmetros de rateio indireto.',
    });
    setParametersSaving(false);
    if (succeeded) {
      setParametersDraft({
        productiveHours: String(parameters.productiveHours),
        monthlyRevenue: String(parameters.monthlyRevenue),
        method: parameters.method,
      });
    }
  }

  async function saveExpense(expense) {
    setExpenseSaving(true);
    const existing = expenseModal?.id ? expenseModal : null;
    await onRun(async () => {
      const savedExpense = await saveIndirectExpense(expense, user.uid, existing?.id || '');
      onIndirectExpenseSaved(savedExpense);
      setExpenseModal(null);
      return savedExpense;
    }, undefined, {
      action: existing ? 'update' : 'create',
      entity: 'expense',
      entityId: existing?.id || '',
      sourceScreen: 'despesas',
      summary: `${existing ? 'Atualizou' : 'Cadastrou'} a despesa "${expense.description}".`,
    });
    setExpenseSaving(false);
  }

  async function toggleExpense(expense) {
    await onRun(async () => {
      const savedExpense = await saveIndirectExpense({
        ...expense,
        includedInAllocation: !expense.includedInAllocation,
      }, user.uid, expense.id);
      onIndirectExpenseSaved(savedExpense);
      return savedExpense;
    }, undefined, {
      action: 'allocation',
      entity: 'expense',
      entityId: expense.id,
      sourceScreen: 'despesas',
      summary: `${expense.includedInAllocation ? 'Removeu' : 'Incluiu'} "${expense.description}" do rateio.`,
    });
  }

  async function removeExpense(expense) {
    if (!window.confirm(`Excluir a despesa "${expense.description}"?`)) return;
    await onRun(async () => {
      await deleteIndirectExpense(expense.id, user.uid);
      onIndirectExpenseDeleted(expense.id);
    }, undefined, {
      action: 'delete',
      entity: 'expense',
      entityId: expense.id,
      sourceScreen: 'despesas',
      summary: `Excluiu a despesa "${expense.description}".`,
    });
  }

  async function downloadOriginal(report) {
    await onRun(async () => {
      const blob = await loadDreAttachment(report);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = report.attachmentName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  function downloadDreTemplate() {
    const content = '\uFEFFConta;Classificação;01/2026;02/2026;03/2026\r\n5.3.03.001;5.3.03.001 Aluguel;-1000,00;-1000,00;-1000,00\r\n';
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'modelo-importacao-dre.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  const sortedReports = dreReports.slice().sort((left, right) => (
    new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime()
  ));
  const dreExpenses = (activeDreReport?.accounts || []).filter((account) => account.type === 'indirect');
  return <>
    <div className="action-row rateio-page-heading">
      <div><h2>Despesas indiretas e rateio</h2><p className="muted">Cadastre os custos operacionais e defina como serão considerados nos produtos.</p></div>
      <div className="button-group rateio-actions">
        <button className="primary-button" onClick={() => setExpenseModal(emptyExpense())}><Plus size={16} /> Adicionar Despesa</button>
        <label className="secondary-button file-picker"><Upload size={15} />{parsing ? 'Lendo arquivo…' : 'Importar DRE (PDF/CSV)'}<input type="file" accept=".pdf,.csv,application/pdf,text/csv" onChange={inspectFile} disabled={parsing || importSaving} /></label>
        <details className="rateio-help"><summary aria-label="Ajuda sobre a importação do DRE" title="Ajuda"><CircleHelp size={18} /></summary><div role="tooltip"><strong>Importação do DRE</strong><p>Os valores são médias mensais. O sistema sugere despesas indiretas e ignora subtotais; confira as contas antes de importar. Os arquivos originais ficam disponíveis no histórico.</p></div></details>
        <button type="button" className="rateio-template-link" onClick={downloadDreTemplate}>Planilha modelo CSV</button>
      </div>
    </div>
    <p className="rateio-legacy-note">Despesas cadastradas antes desta atualização foram preservadas no histórico legado e não foram atribuídas automaticamente a um usuário. Para usá-las no novo rateio, cadastre-as na lista deste usuário.</p>
    {importError && <div className="stock-import-errors dre-import-error"><strong>Não foi possível importar o DRE.</strong><p>{importError}</p></div>}
    {pendingImport && <section className="panel table-panel"><div className="panel-heading"><div><h2>Revise o DRE antes de importar</h2><p className="muted">{pendingImport.file.name} · {pendingImport.months.length} meses · {pendingImport.accounts.length} contas detalhadas</p></div><div className="button-group"><button className="secondary-button" onClick={() => setPendingImport(null)}>Cancelar</button><button className="primary-button" onClick={importReport} disabled={importSaving}>{importSaving ? 'Importando…' : 'Confirmar importação'}</button></div></div>
      <div className="table-wrap dre-review-table"><table><thead><tr><th>Conta</th><th>Descrição</th><th>Média mensal</th><th>Classificação</th><th>Incluir no rateio</th></tr></thead><tbody>
        {pendingImport.accounts.map((account) => <tr key={account.code}><td>{account.code}</td><td><strong>{account.name}</strong></td><td>{money(account.monthlyAverage)}</td><td><select aria-label={`Classificação de ${account.name}`} value={account.type} onChange={(event) => {
          const type = event.currentTarget.value;
          setPendingImport((current) => ({ ...current, accounts: current.accounts.map((item) => item.code === account.code ? { ...item, type, includedInAllocation: type === 'indirect' ? (item.type === 'indirect' ? item.includedInAllocation : true) : false } : item) }));
        }}><option value="direct">Direta</option><option value="indirect">Indireta</option><option value="excluded">Não classificar</option></select></td><td>{account.type === 'indirect' ? <label className="check-label"><input type="checkbox" checked={account.includedInAllocation} onChange={(event) => {
          const includedInAllocation = event.currentTarget.checked;
          setPendingImport((current) => ({ ...current, accounts: current.accounts.map((item) => item.code === account.code ? { ...item, includedInAllocation } : item) }));
        }} /> Sim</label> : '—'}</td></tr>)}
      </tbody></table></div>
    </section>}
    <div className="metric-grid rateio-metric-grid">
      <article className="metric-card"><div className="metric-icon blue"><CircleDollarSign size={19} /></div><p>Despesas Indiretas / Mês</p><strong>{money(rateio.totalMonthlyExpenses)}</strong><small>Somente valores marcados para rateio</small></article>
      <article className="metric-card rateio-highlight"><div className="metric-icon violet"><Clock3 size={19} /></div><p>Custo Hora Operacional</p><strong>{money(rateioPreview.custo_hora)}<small className="metric-unit">/h</small></strong><small>Despesas ÷ horas produtivas</small></article>
      <article className="metric-card rateio-highlight"><div className="metric-icon green"><TrendingUp size={19} /></div><p>Taxa de Despesa Fixa</p><strong>{rateioPreview.percentual_despesa_fixa.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%</strong><small>Despesas ÷ faturamento médio</small></article>
      <article className="metric-card"><div className="metric-icon amber"><FileText size={19} /></div><p>Origem dos Dados</p><strong className="rateio-origin">{rateio.dataOrigin}</strong><small>Fontes atualmente incluídas</small></article>
    </div>
    <section className="panel rateio-parameters">
      <div className="rateio-section-heading"><div><h2>Parâmetros e Customização do Rateio</h2><p className="muted">Os indicadores são recalculados automaticamente conforme as despesas e os parâmetros.</p></div><BadgeDollarSign size={20} /></div>
      <form className="rateio-parameter-form" onSubmit={saveParameters}>
        <Field label="Horas Produtivas / Mês"><input type="number" min="0.01" step="0.01" value={parametersDraft.productiveHours} onChange={(event) => updateParametersDraft('productiveHours', event.currentTarget.value)} required /></Field>
        <Field label="Faturamento Médio Mensal (R$)"><input type="number" min="0" step="0.01" value={parametersDraft.monthlyRevenue} onChange={(event) => updateParametersDraft('monthlyRevenue', event.currentTarget.value)} required /></Field>
        <Field label="Método de Rateio Padrão nos Produtos"><select value={parametersDraft.method} onChange={(event) => updateParametersDraft('method', event.currentTarget.value)}><option value="hour">Por Hora de Produção (R$/h)</option><option value="percentage">Por Percentual sobre Venda (% Markup Divisor)</option></select></Field>
        <button className="primary-button" disabled={parametersSaving}>{parametersSaving ? 'Salvando…' : 'Salvar Parâmetros'}</button>
      </form>
      {rateio.metodo_rateio_padrao === 'hour'
        ? <p className="rateio-method-note">No método por hora, cada produto recebe o custo-hora multiplicado pelas horas de produção informadas por unidade.</p>
        : <p className="rateio-method-note">No método percentual, a taxa de despesas é aplicada ao divisor do preço sugerido. Se a taxa atingir 100%, o preço sugerido ficará indisponível.</p>}
    </section>
    <section className="panel rateio-tabs-panel">
      <div className="rateio-tabs" role="tablist" aria-label="Dados de despesas e DRE">
        <button type="button" role="tab" aria-selected={activeTab === 'expenses'} className={activeTab === 'expenses' ? 'selected' : ''} onClick={() => setActiveTab('expenses')}>Despesas Indiretas (Rateio)</button>
        <button type="button" role="tab" aria-selected={activeTab === 'history'} className={activeTab === 'history' ? 'selected' : ''} onClick={() => setActiveTab('history')}>Histórico de DREs</button>
      </div>
      {activeTab === 'expenses' ? <div className="table-wrap rateio-expense-table"><table><thead><tr><th>Descrição</th><th>Categoria</th><th>Data de criação</th><th>Origem</th><th>Valor Mensal (R$)</th><th>Incluir no Rateio</th><th>Ações</th></tr></thead><tbody>
        {rateio.expenses.map((expense) => <tr key={`manual-${expense.id}`}><td><strong>{expense.description}</strong></td><td>{expense.category}</td><td>{dateLabel(expense.createdAt)}</td><td><span className="rateio-source manual">Manual</span></td><td>{money(expense.amount)}</td><td><button type="button" role="switch" aria-checked={expense.includedInAllocation} className={`switch ${expense.includedInAllocation ? 'on' : ''}`} onClick={() => toggleExpense(expense)} aria-label={`Alternar rateio de ${expense.description}`}><span /></button></td><td><div className="button-group"><button className="icon-button" title="Editar despesa" aria-label={`Editar ${expense.description}`} onClick={() => setExpenseModal(expense)}><Pencil size={14} /></button><button className="icon-button danger-text" title="Excluir despesa" aria-label={`Excluir ${expense.description}`} onClick={() => removeExpense(expense)}><Trash2 size={14} /></button></div></td></tr>)}
        {dreExpenses.map((account) => <tr key={`dre-${account.code}`}><td><strong>{account.name}</strong><small className="table-sub">{account.code} · {activeDreReport?.attachmentName}</small></td><td><select aria-label={`Categoria de ${account.name}`} value={account.category || inferCategory(account.name)} onChange={(event) => updateDreAccount(account, { category: event.currentTarget.value }, `Alterou a categoria da conta ${account.code} do DRE.`)}>{categories.map((category) => <option value={category} key={category}>{category}</option>)}</select></td><td><span className="rateio-source dre">DRE</span></td><td>{money(account.monthlyAverage)}</td><td><button type="button" role="switch" aria-checked={Boolean(account.includedInAllocation)} className={`switch ${account.includedInAllocation ? 'on' : ''}`} onClick={() => updateDreAccount(account, { includedInAllocation: !account.includedInAllocation }, `${account.includedInAllocation ? 'Removeu' : 'Incluiu'} a conta ${account.code} no rateio.`)} aria-label={`Alternar rateio da conta ${account.name}`}><span /></button></td><td>—</td></tr>)}
      </tbody></table>{!rateio.expenses.length && !dreExpenses.length && <div className="empty-state"><CircleDollarSign size={25} /><p>Nenhuma despesa indireta cadastrada ou DRE ativo.</p></div>}</div>
        : <div className="table-wrap rateio-history-table"><table><thead><tr><th>Arquivo</th><th>Período</th><th>Contas</th><th>Importado em</th><th>Usar no Rateio</th><th>Original</th></tr></thead><tbody>
          {sortedReports.map((report) => <tr key={report.id}><td><strong>{report.attachmentName}</strong></td><td>{report.periodStart} a {report.periodEnd}</td><td>{report.accounts?.length || 0}</td><td>{dateLabel(report.createdAt)}</td><td><button type="button" role="switch" aria-checked={report.id === activeDreReportId} className={`switch ${report.id === activeDreReportId ? 'on' : ''}`} onClick={() => toggleActiveReport(report)} aria-label={`Usar ${report.attachmentName} no rateio`}><span /></button></td><td><button className="secondary-button" onClick={() => downloadOriginal(report)}><Download size={15} /> Baixar</button></td></tr>)}
        </tbody></table>{!sortedReports.length && <div className="empty-state"><FileText size={25} /><p>Nenhum DRE importado.</p></div>}</div>}
    </section>
    {expenseModal && <ExpenseModal expense={expenseModal.id ? expenseModal : null} onClose={() => setExpenseModal(null)} onSave={saveExpense} saving={expenseSaving} />}
  </>;
}
