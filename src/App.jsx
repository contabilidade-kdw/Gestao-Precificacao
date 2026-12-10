import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword, onAuthStateChanged, signInWithEmailAndPassword,
  signOut, updateProfile,
} from 'firebase/auth';
import {
  addDoc, adjustProductStock, approveQuote, authenticateDemo, cancelQuoteExceptionally, cancelQuoteOutOfTerm, collection, deleteDoc, deleteRejectedQuote, deleteStockReportProduct, doc, finalizeQuoteSale, getDemoAdmin, getDoc,
  ensureFirebaseProfile, importStockBatch, importStockReportBatch, isQuoteExpired, listChatContacts, listChatConversations, listChatMessages, listHistoryActors, listProfiles, listStockReportProducts, onSnapshot, query, resetDemoData,
  cancelSaleInvoice, registerSaleInvoice, rejectQuote, sendChatMessage, where, writeBatch,
  serverTimestamp, setDoc, updateDoc,
} from './data.js';
import {
  Activity, ArrowDownToLine, ArrowUpFromLine, BadgeDollarSign, Boxes,
  Ban, Check, CheckCheck, ChevronDown, CircleDollarSign, ClipboardList, Download, FileText,
  History, LayoutDashboard, LogOut, MessageCircle, Package, Pencil, Plus, Search, Send, ShieldCheck,
  RotateCcw, ShoppingCart, Tag, Trash2, Upload, Users, X, Monitor,
} from 'lucide-react';
import { db, demoMode, realtimeSupabase, supabase, supabaseConfigured } from './supabase.js';
import { firebaseAuth, firebaseConfigured } from './firebase.js';
import { parseErpStockFile, parseStockFile, planStockImport } from './stockImport.js';
import { parseStockMovementReport } from './utils/stockReportParser.js';
import { parseDreFile } from './dreImport.js';
import { loadDreAttachment, removeDreAttachment, saveDreAttachment } from './dreAttachments.js';
import { FinishedProductsCatalog, MaterialsCatalog } from './StockCatalogs.jsx';
import {
  isInvoiceNumberProvided, isSaleInvoiceCancelled, isSaleInvoiceValidated, isValidInvoiceAccessKey,
} from './invoiceAccessKey.js';

const screens = [
  { id: 'painel', label: 'Painel de gestão', icon: LayoutDashboard },
  { id: 'produtos', label: 'Estoque produtos acabados', icon: Package },
  { id: 'cadastro-produto', label: 'Cadastro e composição de custo do produto acabado', navLabel: 'Cadastro e composição', permission: 'produtos', icon: ClipboardList },
  { id: 'estoque', label: 'Estoque de materiais', icon: Boxes },
  { id: 'orcamentos', label: 'Orçamentos', icon: FileText },
  { id: 'vendas', label: 'Vendas realizadas', icon: ShoppingCart },
  { id: 'faturamento', label: 'Faturamento', icon: BadgeDollarSign },
  { id: 'despesas', label: 'Despesas e DRE', icon: CircleDollarSign },
  { id: 'historico', label: 'Histórico do sistema', icon: History },
  { id: 'chat', label: 'Chat da equipe', icon: MessageCircle },
  { id: 'perfis', label: 'Perfis e acessos', icon: Users },
];
const permissionScreens = screens;
const money = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
const stockQuantityFormatter = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });
const stockQuantityLabel = (value) => stockQuantityFormatter.format(Number(value) || 0);
const dateLabel = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('pt-BR') : '—';
};
const dateOnlyValue = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const dateFilterValue = (value) => {
  if (value == null || value === '') return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value && typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  return date && !Number.isNaN(date.getTime()) ? dateOnlyValue(date) : '';
};
const dateOnlyLabel = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return dateLabel(value);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString('pt-BR');
};
const productDraftStorageKey = 'atrativa-new-product-draft';
const emptyProductDraft = () => ({
  name: '', sku: '', stock: '0', description: '', purchaseCost: '0', laborCost: '0',
  packagingCost: '0', otherCost: '0', monthlyVolume: '100', margin: '30', rateioEnabled: true,
});
const readProductDraft = () => {
  const savedDraft = sessionStorage.getItem(productDraftStorageKey);
  return savedDraft ? { ...emptyProductDraft(), ...JSON.parse(savedDraft) } : emptyProductDraft();
};
const roundMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const uid = () => Math.random().toString(36).slice(2, 10);
const asNumber = (value) => Number.parseFloat(value) || 0;
const normalizePhone = (value) => String(value || '').replace(/\D/g, '');
const userError = (error) => {
  const messages = {
    'auth/invalid-credential': 'E-mail ou senha inválidos.',
    'auth/invalid-email': 'Informe um endereço de e-mail válido.',
    'auth/email-already-in-use': 'Este e-mail já possui cadastro.',
    'auth/weak-password': 'A senha deve ter pelo menos 6 caracteres.',
    'auth/too-many-requests': 'Muitas tentativas. Aguarde um momento antes de tentar novamente.',
    'auth/network-request-failed': 'Não foi possível conectar ao serviço de autenticação.',
    'weak_password': 'A senha deve ter pelo menos 6 caracteres.',
    'user_already_exists': 'Este e-mail já possui cadastro.',
    'email_exists': 'Este e-mail já possui cadastro.',
    'invalid_credentials': 'E-mail ou senha inválidos.',
    'permission-denied': 'Seu perfil não tem permissão para esta ação.',
    '42501': 'Seu perfil não tem permissão para esta ação.',
    '23514': 'A operação viola uma regra de estoque ou venda.',
  };
  return messages[error.code] || error.message || 'Não foi possível concluir a operação.';
};

function Field({ label, children, className = '' }) {
  return <label className={`field ${className}`}><span>{label}</span>{children}</label>;
}

// Em App.jsx
function Modal({ title, onClose, children, className = '', closeDisabled = false, closeOnBackdrop = false, hideCloseButton = true }) {
  return <div className="modal-backdrop" onMouseDown={(event) => !closeDisabled && closeOnBackdrop && event.target === event.currentTarget && onClose()}>
    <section className={`modal ${className}`}><header><h2>{title}</h2>{!hideCloseButton && <button className="icon-button" onClick={onClose} aria-label="Fechar" disabled={closeDisabled}><X size={19} /></button>}</header>{children}</section>
  </div>;
}

function QuotePreview({ quote, pending = false }) {
  const discount = `${Number(quote.discountPercent) || 0}% · ${money(quote.discountAmount)}`;
  const status = quote.exceptionalCancelled ? 'Cancelado excepcionalmente'
    : quote.outOfTermCancelled ? 'Cancelado fora do prazo'
      : quote.status === 'effective' ? 'Venda registrada'
        : quote.status === 'approved' ? 'Aprovado'
          : quote.status === 'rejected' ? 'Recusado' : 'Pendente de aprovação';
  return <article className="quote-preview-document">
    {pending && <div className="quote-preview-watermark" aria-hidden="true">Pendente de aprovação</div>}
    <div className="quote-preview-content">
      <header className="quote-preview-header"><strong>ATRATIVA</strong><span>ORÇAMENTO</span></header>
      <section className="quote-preview-customer"><span>Cliente</span><strong>{quote.customer || '—'}</strong>{quote.customerEmail && <small>{quote.customerEmail}</small>}</section>
      <div className="quote-preview-details">
        <div><span>Data do orçamento</span><strong>{dateLabel(quote.createdAt)}</strong></div>
        <div><span>Válido até</span><strong>{dateOnlyLabel(quote.validUntil)}</strong></div>
        <div><span>Forma de pagamento</span><strong>{quote.paymentMethod || 'A combinar'}</strong></div>
        <div><span>Condição de pagamento</span><strong>{quote.paymentTerms || 'A combinar'}</strong></div>
      </div>
      <div className="quote-preview-items">
        <div className="quote-preview-item quote-preview-item-heading"><span>Produto</span><span>Qtd.</span><span>Preço unit.</span><span>Desconto</span><span>Total</span></div>
        <div className="quote-preview-item"><strong>{quote.productName || '—'}</strong><span>{quote.quantity || 0}</span><span>{money(quote.unitPrice)}</span><span>{discount}</span><strong>{money(quote.total)}</strong></div>
      </div>
      <div className="quote-preview-total"><span>Total do orçamento</span><strong>{money(quote.total)}</strong></div>
      <div className="quote-preview-status"><span>Status</span><strong>{status}</strong>{Number(quote.revisionNumber) > 1 && <small>Revisão {quote.revisionNumber}</small>}</div>
    </div>
  </article>;
}

async function exportQuotePdf(quote, profiles, onRun, sourceScreen = 'orcamentos') {
  const profileNames = new Map((profiles || []).map((person) => [person.id, person.name || person.email || '']));
  const quoteCreatorName = quote.createdByName || profileNames.get(quote.createdBy) || '—';
  const quoteApproverName = quote.approvedByName || profileNames.get(quote.approvedBy) || '—';
  await onRun(async () => {
    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 18;
    let y = 24;

    pdf.setProperties({ title: `Orçamento - ${quote.customer}`, author: 'Atrativa' });
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(20);
    pdf.text('ATRATIVA', margin, y);
    pdf.setFontSize(12);
    pdf.text('ORÇAMENTO', pageWidth - margin, y, { align: 'right' });
    y += 7;
    pdf.setDrawColor(220, 226, 236);
    pdf.line(margin, y, pageWidth - margin, y);
    y += 12;

    const addField = (label, value) => {
      const labelText = `${label}:`;
      pdf.setFontSize(9);
      pdf.setFont('helvetica', 'bold');
      const valueX = margin + pdf.getTextWidth(labelText) + 4;
      const valueLines = pdf.splitTextToSize(String(value || '—'), pageWidth - margin - valueX);
      pdf.text(labelText, margin, y);
      pdf.setFont('helvetica', 'normal');
      pdf.text(valueLines, valueX, y);
      y += Math.max(5, valueLines.length * 5) + 3;
      if (y > pageHeight - margin - 10) {
        pdf.addPage();
        y = margin;
      }
    };

    addField('Cliente', quote.customer);
    if (quote.customerEmail) addField('E-mail', quote.customerEmail);
    addField('Data do orçamento', dateLabel(quote.createdAt));
    addField('Válido até', dateOnlyLabel(quote.validUntil));
    addField('Forma de pagamento', quote.paymentMethod || 'A combinar');
    addField('Condição de pagamento', quote.paymentTerms || 'A combinar');
    y += 3;

    const columns = [
      { label: 'Produto', width: 64 },
      { label: 'Qtd.', width: 16 },
      { label: 'Preço unit.', width: 30 },
      { label: 'Desconto', width: 33 },
      { label: 'Total', width: 31 },
    ];
    const rowValues = [
      quote.productName,
      String(quote.quantity),
      money(quote.unitPrice).replace(/\u00a0/g, ' '),
      `${Number(quote.discountPercent) || 0}% (${money(quote.discountAmount).replace(/\u00a0/g, ' ')})`,
      money(quote.total).replace(/\u00a0/g, ' '),
    ];
    const rowLines = rowValues.map((value, index) => pdf.splitTextToSize(value, columns[index].width - 4));
    const rowHeight = Math.max(12, ...rowLines.map((lines) => lines.length * 5 + 6));
    const drawRow = (lines, height, header = false) => {
      let x = margin;
      columns.forEach((column, index) => {
        if (header) {
          pdf.setFillColor(243, 246, 251);
          pdf.rect(x, y, column.width, height, 'F');
        }
        pdf.setDrawColor(220, 226, 236);
        pdf.rect(x, y, column.width, height);
        pdf.setFont('helvetica', header ? 'bold' : 'normal');
        pdf.setFontSize(header ? 8 : 9);
        pdf.setTextColor(52, 64, 84);
        pdf.text(lines[index], x + 2, y + 5);
        x += column.width;
      });
      y += height;
    };

    drawRow(columns.map((column) => [column.label]), 9, true);
    if (y + rowHeight > pageHeight - margin) {
      pdf.addPage();
      y = margin;
    }
    drawRow(rowLines, rowHeight);
    y += 12;
    if (y + 16 > pageHeight - margin) {
      pdf.addPage();
      y = margin;
    }
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12);
    pdf.text(`Total do orçamento: ${money(quote.total).replace(/\u00a0/g, ' ')}`, pageWidth - margin, y, { align: 'right' });
    y += 9;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.text(`Status: ${quote.status === 'effective' ? 'Venda registrada' : 'Aprovado'}`, margin, y);
    if (Number(quote.revisionNumber) > 1) {
      pdf.text(`Revisão ${quote.revisionNumber}`, pageWidth - margin, y, { align: 'right' });
    }
    y += 9;

    const additionalFields = [
      ['Criado por', quoteCreatorName],
      ['Aprovado por', quoteApproverName],
    ].map(([label, value]) => {
      const labelText = `${label}:`;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9);
      const valueX = margin + pdf.getTextWidth(labelText) + 4;
      return {
        labelText,
        valueX,
        valueLines: pdf.splitTextToSize(String(value || '—'), pageWidth - margin - valueX),
      };
    });
    const additionalInfoHeight = 8 + additionalFields.reduce(
      (height, field) => height + Math.max(5, field.valueLines.length * 5) + 3,
      0,
    );
    if (y + additionalInfoHeight > pageHeight - margin) {
      pdf.addPage();
      y = margin;
    }
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.text('Informações Adicionais', margin, y);
    y += 7;
    additionalFields.forEach((field) => {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(9);
      pdf.text(field.labelText, margin, y);
      pdf.setFont('helvetica', 'normal');
      pdf.text(field.valueLines, field.valueX, y);
      y += Math.max(5, field.valueLines.length * 5) + 3;
    });

    const safeCustomer = String(quote.customer || 'cliente')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase() || 'cliente';
    pdf.save(`orcamento-${safeCustomer}.pdf`);
  }, undefined, {
    action: 'export',
    entity: 'quote',
    entityId: quote.id,
    sourceScreen,
    summary: `Exportou em PDF o orçamento de ${quote.customer}.`,
  });
}

function AuthScreen({ onDemoLogin }) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const email = String(form.get('email')).trim();
      const whatsappPhone = normalizePhone(form.get('whatsappPhone'));
      const whatsappOptIn = form.get('whatsappOptIn') === 'on';
      if (demoMode) {
        await onDemoLogin({ email, name: String(form.get('name') || ''), whatsappPhone, whatsappOptIn, signup });
        return;
      }
      if (signup) {
        const credential = await createUserWithEmailAndPassword(
          firebaseAuth,
          email,
          String(form.get('password')),
        );
        const name = String(form.get('name')).trim();
        await updateProfile(credential.user, { displayName: name });
        await ensureFirebaseProfile(credential.user, { name, whatsappPhone, whatsappOptIn });
      } else {
        const credential = await signInWithEmailAndPassword(
          firebaseAuth,
          email,
          String(form.get('password')),
        );
        await ensureFirebaseProfile(credential.user);
      }
    } catch (issue) { setError(userError(issue)); }
    finally { setBusy(false); }
  }
  return <main className="auth-page"><div className="auth-card">
    <div className="brand-mark"><Activity size={25} /></div><p className="eyebrow">GESTÃO INTELIGENTE</p>
    <h1>{signup ? 'Crie seu acesso' : 'Bem-vindo de volta'}</h1>
    <p className="muted">{signup ? 'Após o cadastro, um administrador libera seu perfil.' : 'Entre para acessar seu espaço de gestão.'}</p>
    {demoMode && <div className="quote-info demo-auth-note">Modo local: use admin@prisma.local para entrar como administrador ou darlan@prisma.local para acessar como analista. A senha é apenas demonstrativa.</div>}
    <form onSubmit={submit} className="form-stack">
      {signup && <><Field label="Nome completo"><input name="name" required autoComplete="name" /></Field><Field label="WhatsApp com DDI (opcional)"><input name="whatsappPhone" type="tel" placeholder="+55 11 99999-9999" autoComplete="tel" /></Field><label className="check-label"><input name="whatsappOptIn" type="checkbox" /> Aceito receber mensagens do chat pelo WhatsApp.</label></>}
      <Field label="E-mail"><input name="email" type="email" required autoComplete="email" /></Field>
      <Field label="Senha"><input name="password" type="password" required minLength="6" autoComplete={signup ? 'new-password' : 'current-password'} /></Field>
      {error && <p className="error-text">{error}</p>}
      <button className="primary-button full-button" disabled={busy}>{busy ? 'Aguarde…' : signup ? 'Criar acesso' : 'Entrar'}</button>
    </form>
    <button className="text-button" onClick={() => { setSignup(!signup); setError(''); }}>{signup ? 'Já tenho uma conta · Entrar' : 'Primeiro acesso? Criar conta'}</button>
  </div><span className="auth-footer">Atrativa · Estoque, custos e precificação</span></main>;
}

function SetupNotice() {
  return <main className="setup-page"><div className="setup-card"><div className="brand-mark"><Activity size={25} /></div>
    <p className="eyebrow">CONFIGURAÇÃO NECESSÁRIA</p><h1>Configure Firebase e Supabase</h1>
    <p className="muted">Configure as variáveis <code>VITE_SUPABASE_*</code> e <code>VITE_FIREBASE_*</code> no ambiente de build, usando o arquivo <code>.env</code> em desenvolvimento ou as variáveis/secrets do GitHub Actions na publicação.</p>
    <div className="setup-steps"><span>1</span><p>Configure Firebase Authentication com o provedor de e-mail e senha e habilite a integração Firebase no Supabase.</p><span>2</span><p>Execute a migração SQL e configure as políticas RLS e o bucket privado.</p><span>3</span><p>Cadastre o primeiro administrador conforme o README.</p></div>
  </div></main>;
}

function App() {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [screen, setScreen] = useState(() => sessionStorage.getItem('atrativa-active-screen') || 'painel');

  useEffect(() => {
    sessionStorage.setItem('atrativa-active-screen', screen);
  }, [screen]);

  const [products, setProducts] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [materialMovements, setMaterialMovements] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [dreReports, setDreReports] = useState([]);
  const [dreSettings, setDreSettings] = useState([]);
  const [quotes, setQuotes] = useState([]);
  const [sales, setSales] = useState([]);
  const [movements, setMovements] = useState([]);
  const [stockReportMovements, setStockReportMovements] = useState([]);
  const [stockReportProducts, setStockReportProducts] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [unreadMessages, setUnreadMessages] = useState([]);
  const [onlineUserIds, setOnlineUserIds] = useState([]);
  const [error, setError] = useState('');
 useEffect(() => {
    if (demoMode) {
      try {
        const demoSession = getDemoAdmin();
        setUser(demoSession.user);
        setProfile(demoSession.profile);
      } catch (issue) { setError(userError(issue)); }
      finally { setLoading(false); }
      return undefined;
    }
    if (!firebaseAuth || !supabase) { setLoading(false); return undefined; }

    let currentUid = null;
    const unsubscribe = onAuthStateChanged(firebaseAuth, (firebaseUser) => {
      const currentUser = firebaseUser ? {
        ...firebaseUser,
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        displayName: firebaseUser.displayName,
      } : null;
      if (!currentUser) {
        currentUid = null;
        setError('');
        setUser(null);
        setProfile(null);
        setLoading(false);
        return;
      }

      const isSameUser = currentUid === currentUser.uid;
      currentUid = currentUser.uid;
      setUser(currentUser);

      // Só exibe tela de carregamento no login inicial, nunca na renovação de aba
      if (!isSameUser) {
        setError('');
        setProfile(null);
        setLoading(true);
        queueMicrotask(async () => {
          try {
            await ensureFirebaseProfile(currentUser);
            if (currentUid !== currentUser.uid) return;
            const snapshot = await getDoc(doc(db, 'profiles', currentUser.uid));
            if (currentUid === currentUser.uid) {
              setProfile(snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null);
            }
          } catch (issue) {
            if (currentUid === currentUser.uid) setError(userError(issue));
          } finally {
            if (currentUid === currentUser.uid) setLoading(false);
          }
        });
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!user || !profile?.active) return undefined;
    const refs = {
      products: collection(db, 'products'), expenses: collection(db, 'expenses'),
      materials: collection(db, 'materials'), materialMovements: collection(db, 'materialMovements'),
      quotes: collection(db, 'quotes'), sales: collection(db, 'sales'),
      stockMovements: collection(db, 'stockMovements'), profiles: collection(db, 'profiles'),
      stockReportMovements: collection(db, 'stockReportMovements'),
      stockReportProducts: collection(db, 'stockReportProducts'),
      dreReports: collection(db, 'dreReports'), dreSettings: collection(db, 'dreSettings'),
      auditLogs: collection(db, 'auditLogs'),
    };
    const watch = (ref, setter, enabled = true) => enabled ? onSnapshot(ref, (snapshot) => setter(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))), (issue) => setError(userError(issue))) : () => {};
    const canSee = (key) => profile.role === 'admin' || profile.permissions?.includes(key);
    const unsubscribers = [
      watch(refs.products, setProducts, ['produtos', 'estoque', 'orcamentos', 'vendas', 'painel'].some(canSee)),
      watch(refs.materials, setMaterials, canSee('estoque') || canSee('produtos') || canSee('orcamentos') || canSee('painel')),
      watch(refs.materialMovements, setMaterialMovements, canSee('estoque')),
      watch(refs.expenses, setExpenses, canSee('produtos') || canSee('estoque') || canSee('orcamentos') || canSee('painel')),
      watch(refs.quotes, setQuotes, canSee('orcamentos') || canSee('painel') || canSee('historico')),
      watch(refs.sales, setSales, canSee('vendas') || canSee('faturamento') || canSee('painel') || canSee('historico')),
      watch(refs.stockMovements, setMovements, canSee('estoque') || canSee('painel') || canSee('historico')),
      watch(refs.stockReportMovements, setStockReportMovements, canSee('estoque')),
      watch(refs.stockReportProducts, setStockReportProducts, canSee('estoque')),
      watch(refs.profiles, setProfiles, profile.role === 'admin'),
      watch(refs.dreReports, setDreReports, canSee('despesas') || canSee('produtos') || canSee('painel')),
      watch(refs.dreSettings, setDreSettings, canSee('despesas') || canSee('produtos') || canSee('painel')),
      watch(refs.auditLogs, setAuditLogs, canSee('historico')),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [user, profile]);

  useEffect(() => {
    if (!user || !profile?.active || profile.role === 'admin' || !profile.permissions?.includes('perfis') || demoMode) return undefined;
    let active = true;
    listProfiles()
      .then((result) => {
        if (active) setProfiles(result);
      })
      .catch((issue) => {
        if (active) setError(userError(issue));
      });
    return () => { active = false; };
  }, [user, profile, screen]);

  useEffect(() => {
    const canUseChat = profile?.role === 'admin' || profile?.permissions?.includes('chat');
    if (!user || !profile?.active || !canUseChat) {
      setUnreadMessages([]);
      return undefined;
    }
    return onSnapshot(
      query(collection(db, 'chatMessages'), where('recipientId', '==', user.uid)),
      (snapshot) => setUnreadMessages(snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((message) => !message.readAt)),
      (issue) => setError(userError(issue)),
    );
  }, [user?.uid, profile?.active, profile?.role, profile?.permissions]);

  useEffect(() => {
    const canUseChat = profile?.role === 'admin' || profile?.permissions?.includes('chat');
    if (!user || !profile?.active || !canUseChat || !realtimeSupabase || demoMode) {
      setOnlineUserIds([]);
      return undefined;
    }

    let active = true;
    const channel = realtimeSupabase.channel('app-presence', {
      config: { presence: { key: user.uid } },
    });
    const updateOnlineUsers = () => {
      const onlineIds = new Set();
      Object.values(channel.presenceState()).forEach((presences) => {
        presences.forEach((presence) => {
          if (typeof presence.userId === 'string') onlineIds.add(presence.userId);
        });
      });
      if (active) setOnlineUserIds(Array.from(onlineIds));
    };

    channel
      .on('presence', { event: 'sync' }, updateOnlineUsers)
      .subscribe((status, issue) => {
        if (!active) return;
        if (status === 'SUBSCRIBED') {
          channel.track({ userId: user.uid }).then((trackingStatus) => {
            if (active && trackingStatus !== 'ok') {
              setError(userError(new Error(`Não foi possível registrar sua presença (${trackingStatus}).`)));
            }
          }).catch((trackingError) => {
            if (active) setError(userError(trackingError));
          });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setError(userError(issue || new Error(`Não foi possível sincronizar a presença (${status}).`)));
        }
      });

    return () => {
      active = false;
      void realtimeSupabase.removeChannel(channel);
    };
  }, [user?.uid, profile?.active, profile?.role, profile?.permissions]);

  const allowed = useMemo(() => profile?.role === 'admin' ? screens.map((item) => item.id) : profile?.active ? profile.permissions || [] : [], [profile]);
  const visibleScreens = screens.filter((item) => allowed.includes(item.permission || item.id));
  useEffect(() => {
    if (visibleScreens.length && !visibleScreens.some((item) => item.id === screen)) setScreen(visibleScreens[0].id);
  }, [allowed, screen, visibleScreens]);

  async function logout() {
    if (demoMode) {
      setUser(null);
      setProfile(null);
      return;
    }
    await signOut(firebaseAuth);
  }
  async function demoLogin(credentials) {
    const session = authenticateDemo(credentials);
    setUser(session.user);
    setProfile(session.profile);
    setScreen('painel');
  }

  if ((!supabaseConfigured || !firebaseConfigured) && !demoMode) return <SetupNotice />;
  if (loading) return <div className="loading-screen"><div className="spinner" />Carregando seu espaço…</div>;
  if (!user) return <AuthScreen onDemoLogin={demoLogin} />;
  if (!profile?.active) return <main className="setup-page"><div className="setup-card"><div className="brand-mark"><ShieldCheck size={25} /></div><p className="eyebrow">ACESSO PENDENTE</p><h1>Olá, {profile?.name || user.email}</h1><p className="muted">{profile ? 'Seu cadastro foi recebido. Um administrador precisa ativar seu perfil e conceder as telas permitidas.' : 'Seu usuário não possui um perfil cadastrado. Peça ao administrador para verificar seu acesso.'}</p>{error && <p className="error-text" role="alert">{error}</p>}<button className="secondary-button" onClick={logout}><LogOut size={16} /> Sair</button></div></main>;

  const currentScreen = screens.find((item) => item.id === screen);
  async function run(action, onFailure, auditEvent) {
    setError('');
    try { await action(); } catch (issue) {
      const message = userError(issue);
      setError(message);
      onFailure?.(message);
      return false;
    }
    if (auditEvent) {
      try {
        await addDoc(collection(db, 'auditLogs'), {
          actorId: user.uid,
          actorName: profile.name || user.email,
          action: auditEvent.action,
          entity: auditEvent.entity,
          entityId: auditEvent.entityId || '',
          summary: auditEvent.summary,
          sourceScreen: auditEvent.sourceScreen,
          createdAt: serverTimestamp(),
        });
      } catch (issue) {
        setError(`A alteração foi concluída, mas não foi possível registrá-la no histórico: ${userError(issue)}`);
      }
    }
    return true;
  }
  const activeDreReportId = dreSettings.find((item) => item.id === 'active')?.reportId || '';
  const activeDreReport = dreReports.find((item) => item.id === activeDreReportId) || null;
  const sharedProps = {
    products, materials, materialMovements, expenses, quotes, sales, movements, stockReportMovements,
    stockReportProducts, profiles, auditLogs, profile, user, onRun: run, dreReports, activeDreReport,
    activeDreReportId, unreadMessages, onlineUserIds,
    productCost: (product) => productCost(product, products, expenses, activeDreReport, materials),
  };
  return <div className="app-shell">
    <aside className="sidebar">

      <div className="nav-caption">MENU PRINCIPAL</div>
      <nav>{visibleScreens.map(({ id, label, navLabel, icon: Icon }) => <button key={id} className={`nav-item ${id === 'cadastro-produto' ? 'composition-nav-item' : ''} ${screen === id ? 'selected' : ''}`} onClick={() => setScreen(id)}><Icon size={18} /><span>{navLabel || label}</span>{id === 'orcamentos' && quotes.filter((quote) => quote.status !== 'effective' && !quote.exceptionalCancelled).length > 0 && <span className="nav-count">{quotes.filter((quote) => quote.status !== 'effective' && !quote.exceptionalCancelled).length}</span>}{id === 'chat' && unreadMessages.length > 0 && <span className="chat-nav-unread-dot" role="img" aria-label="Mensagens não lidas" title="Mensagens não lidas" />}</button>)}</nav>
      <div className="sidebar-bottom"><div className="user-chip"><div className="avatar">{(profile.name || user.email || 'U').charAt(0).toUpperCase()}</div><div className="user-details"><strong>{profile.name || user.email}</strong><small>{profile.role === 'admin' ? 'Administrador' : profile.role === 'analyst' ? 'Analista' : 'Usuário autorizado'}</small></div><button className="icon-button logout" title="Sair" onClick={logout}><LogOut size={17} /></button></div></div>
    </aside>
    <main className="main-area"><header className={`topbar ${screen === 'cadastro-produto' ? 'composition-topbar' : ''}`}><div><p className="breadcrumb">Atrativa <span>/</span> {currentScreen?.label}</p><h1>{currentScreen?.label}</h1></div><div className="topbar-meta"><span className="live-dot" />{demoMode ? 'Demonstração local' : 'Dados sincronizados'}<ChevronDown size={15} /></div></header>
      {demoMode && <div className="demo-banner"><span>Modo demonstração · os dados ficam salvos somente neste navegador.</span><button className="text-button" onClick={() => { if (window.confirm('Restaurar os dados de exemplo? Isso substituirá os dados locais atuais.')) resetDemoData(); }}>Restaurar dados de exemplo</button></div>}
      {error && <div className="alert-error"><span>{error}</span><button onClick={() => setError('')} aria-label="Fechar"><X size={16} /></button></div>}
      <div className="page-content"><FinishedProductsCatalog {...sharedProps} screen={screen} onScreenChange={setScreen} />
        {screen === 'painel' && <Dashboard {...sharedProps} />}
        {screen === 'produtos' && <ProductsPage {...sharedProps} hideProductCatalog />}
        {screen === 'estoque' && <StockPage {...sharedProps} />}
        {screen === 'orcamentos' && <QuotesPage {...sharedProps} />}
        {screen === 'vendas' && <SalesPage {...sharedProps} />}
        {screen === 'faturamento' && <BillingPage {...sharedProps} />}
        {screen === 'despesas' && <DreExpensesPage {...sharedProps} />}
        {screen === 'historico' && <HistoryPage {...sharedProps} />}
        {screen === 'chat' && <ChatPage {...sharedProps} />}
        {screen === 'perfis' && <ProfilesPage {...sharedProps} />}
      </div>
    </main>
  </div>;
}

function Dashboard({ products, materials = [], expenses, quotes, sales, activeDreReport }) {
  const [belowCostOnly, setBelowCostOnly] = useState(false);
  const belowCostSales = sales.filter((sale) => Number(sale.unitPrice) < Number(sale.unitCost));
  const filteredSales = (belowCostOnly ? belowCostSales : sales)
    .slice().sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt));
  const stockValue = products.reduce((sum, product) => sum + (Number(product.stock) || 0) * productCost(product, products, expenses, activeDreReport, materials), 0);
  const totalSold = sales.reduce((sum, sale) => sum + (Number(sale.total) || 0), 0);
  const effective = quotes.filter((quote) => quote.status === 'effective').length;
  const pending = quotes.filter((quote) => ['pending', 'approved'].includes(quote.status)).length;
  const metrics = [
    { title: 'Valor em estoque', value: money(stockValue), hint: `${products.reduce((sum, item) => sum + (Number(item.stock) || 0), 0)} unidades disponíveis`, icon: Boxes, tone: 'blue' },
    { title: 'Vendas realizadas', value: money(totalSold), hint: `${sales.length} itens vendidos`, icon: CircleDollarSign, tone: 'green' },
    { title: 'Orçamentos efetivados', value: effective, hint: 'convertidos em venda', icon: Check, tone: 'violet' },
    { title: 'Orçamentos em aberto', value: pending, hint: 'aguardando conclusão', icon: ClipboardList, tone: 'amber' },
  ];
  return <><div className="welcome-row"><div><h2>Visão geral</h2><p className="muted">Acompanhe os principais indicadores da sua operação.</p></div><span className="date-pill">{new Date().toLocaleDateString('pt-BR', { dateStyle: 'long' })}</span></div>
    <div className="metric-grid">{metrics.map(({ title, value, hint, icon: Icon, tone }) => <article className="metric-card" key={title}><div className={`metric-icon ${tone}`}><Icon size={19} /></div><p>{title}</p><strong>{value}</strong><small>{hint}</small></article>)}</div>
    <section className="panel table-panel"><div className="panel-heading"><div><h2>{belowCostOnly ? 'Vendas abaixo do custo' : 'Vendas recentes'}</h2><p className="muted">{belowCostOnly ? 'Cada venda exibe a justificativa registrada.' : 'Itens efetivamente vendidos, não apenas orçados.'}</p></div><button className={`secondary-button ${belowCostOnly ? 'filter-active' : ''}`} onClick={() => setBelowCostOnly(!belowCostOnly)}><Search size={16} />{belowCostOnly ? 'Mostrar todas' : `Abaixo do custo (${belowCostSales.length})`}</button></div>
      <SalesTable sales={belowCostOnly ? filteredSales : filteredSales.slice(0, 8)} empty="Nenhuma venda registrada." />
    </section>
  </>;
}

function timeValue(value) { return value ? new Date(value).getTime() : 0; }

function dreTypeLabel(type) {
  if (type === 'direct') return 'Direta';
  if (type === 'indirect') return 'Indireta';
  return 'Fora do rateio';
}

function sumDreAccounts(accounts, predicate = () => true) {
  return (accounts || []).filter(predicate).reduce((sum, account) => sum + (Number(account.monthlyAverage) || 0), 0);
}

function dateTimeLabel(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium' }).format(date)
    : '—';
}

function HistoryPage({ auditLogs, movements, quotes, sales, profiles }) {
  const [search, setSearch] = useState('');
  const [actorNames, setActorNames] = useState({});
  const [actorError, setActorError] = useState('');
  const profileNames = new Map((profiles || []).map((person) => [person.id, person.name]));
  const events = [
    ...(auditLogs || []).map((item) => ({
      id: `audit-${item.id}`, createdAt: item.createdAt,
      actorId: item.actorId, actorName: item.actorName || profileNames.get(item.actorId) || '',
      type: item.entity || 'Sistema', summary: item.summary || item.action || 'Atividade registrada',
    })),
    ...(movements || []).filter((item) => item.type !== 'sale').map((item) => ({
      id: `movement-${item.id}`, createdAt: item.createdAt,
      actorId: item.createdBy, actorName: item.createdByName || profileNames.get(item.createdBy) || '',
      type: 'Estoque',
      summary: `${item.type === 'in' ? 'Entrada' : item.type === 'sale' ? 'Baixa por venda' : 'Saída'} de ${item.quantity} un. · ${item.productName}${item.reason ? ` · ${item.reason}` : ''}`,
    })),
    ...(quotes || []).map((item) => ({
      id: `quote-${item.id}`, createdAt: item.createdAt,
      actorId: item.createdBy, actorName: item.createdByName || profileNames.get(item.createdBy) || '',
      type: 'Orçamento',
      summary: `Orçamento criado para ${item.customer} · ${item.quantity} un. de ${item.productName} · ${item.exceptionalCancelled ? 'cancelado excepcionalmente' : item.status === 'effective' ? 'venda registrada' : item.status === 'approved' ? 'aprovado' : item.status === 'rejected' ? 'recusado' : 'em aberto'}`,
    })),
    ...(sales || []).map((item) => ({
      id: `sale-${item.id}`, createdAt: item.createdAt,
      actorId: item.createdBy, actorName: item.createdByName || profileNames.get(item.createdBy) || '',
      type: 'Venda',
      summary: `Venda para ${item.customer} · ${item.quantity} un. de ${item.productName} · ${money(item.total)}`,
    })),
  ].sort((left, right) => timeValue(right.createdAt) - timeValue(left.createdAt));
  const actorIdsKey = JSON.stringify([...new Set(events.filter((item) => !item.actorName && item.actorId && item.actorId !== 'initial').map((item) => item.actorId))].sort());
  useEffect(() => {
    if (demoMode || actorIdsKey === '[]') return undefined;
    let active = true;
    setActorError('');
    const actorIds = JSON.parse(actorIdsKey);
    listHistoryActors(actorIds)
      .then((names) => {
        if (active) setActorNames((current) => ({ ...current, ...names }));
      })
      .catch((issue) => {
        if (active) setActorError(userError(issue));
      });
    return () => { active = false; };
  }, [actorIdsKey]);
  const displayEvents = events.map((item) => ({
    ...item,
    actorName: item.actorName || actorNames[item.actorId] || (item.actorId && item.actorId !== 'initial' ? 'Usuário' : 'Sistema'),
  }));
  const searchTerm = search.trim().toLocaleLowerCase('pt-BR');
  const filteredEvents = displayEvents.filter((item) => `${item.actorName} ${item.type} ${item.summary}`.toLocaleLowerCase('pt-BR').includes(searchTerm));
  return <>
    <div className="action-row"><div><h2>Histórico de movimentações</h2><p className="muted">Ações de gestão, estoque, orçamentos, vendas, despesas e mensagens em ordem cronológica.</p></div><Field label="Filtrar histórico"><input aria-label="Filtrar histórico" value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="Usuário, tipo ou descrição" /></Field></div>
    {actorError && <p className="error-text" role="alert">Não foi possível carregar alguns nomes de usuários: {actorError}</p>}
    <section className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>Data e hora</th><th>Usuário</th><th>Movimentação</th><th>Descrição</th></tr></thead><tbody>
      {filteredEvents.map((item) => <tr key={item.id}><td>{dateTimeLabel(item.createdAt)}</td><td><strong>{item.actorName}</strong></td><td><span className="history-type">{item.type}</span></td><td>{item.summary}</td></tr>)}
    </tbody></table>{!filteredEvents.length && <div className="empty-state"><History size={26} /><p>{events.length ? 'Nenhuma movimentação corresponde ao filtro.' : 'As movimentações aparecerão aqui.'}</p></div>}</div></section>
  </>;
}

function chatConversationId(firstUid, secondUid) {
  return [firstUid, secondUid].sort().join('__');
}

function canChat(person) {
  return person?.active === true && (person.role === 'admin' || person.permissions?.includes('chat'));
}

function ChatPage({ profiles, profile, user, onRun, unreadMessages, onlineUserIds }) {
  const [contacts, setContacts] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [messages, setMessages] = useState([]);
  const [selectedContactId, setSelectedContactId] = useState('');
  const [draft, setDraft] = useState('');
  const [contactError, setContactError] = useState('');
  const [messageError, setMessageError] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef(null);
  const selectedContact = contacts.find((contact) => contact.id === selectedContactId) || null;
  const selectedContactOnline = selectedContact ? onlineUserIds.includes(selectedContact.id) : false;
  const currentConversationId = selectedContact ? chatConversationId(user.uid, selectedContact.id) : '';
  const refreshConversations = useCallback(
    () => listChatConversations(user.uid),
    [user.uid],
  );
  const refreshMessages = useCallback(
    (conversationId) => listChatMessages(conversationId),
    [],
  );

  useEffect(() => {
    let active = true;
    setContactError('');
    if (demoMode) {
      setContacts(profiles.filter((person) => person.id !== user.uid && canChat(person))
        .map((person) => ({ id: person.id, name: person.name || person.email })));
      return () => { active = false; };
    }
    listChatContacts().then((result) => {
      if (active) setContacts(result);
    }).catch((issue) => {
      if (active) setContactError(userError(issue));
    });
    return () => { active = false; };
  }, [profiles, user.uid, profile.role, profile.permissions]);

  useEffect(() => {
    let active = true;
    let requestPending = false;
    const refresh = async () => {
      if (requestPending) return;
      requestPending = true;
      try {
        const nextConversations = await refreshConversations();
        if (!active) return;
        setConversations(nextConversations);
        if (!currentConversationId) {
          setMessages([]);
          setMessageError('');
          return;
        }
        const nextMessages = await refreshMessages(currentConversationId);
        if (active) {
          setMessages(nextMessages.sort((left, right) => timeValue(left.createdAt) - timeValue(right.createdAt)));
          setMessageError('');
        }
      } catch (issue) {
        if (active) setMessageError(userError(issue));
      } finally {
        requestPending = false;
      }
    };

    if (!currentConversationId) setMessages([]);
    void refresh();
    const intervalId = window.setInterval(() => { void refresh(); }, 3000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [currentConversationId, refreshConversations, refreshMessages]);

  useEffect(() => {
    const unread = messages.filter((message) => message.recipientId === user.uid && !message.readAt);
    if (!unread.length) return;
    Promise.all(unread.map((message) => updateDoc(doc(db, 'chatMessages', message.id), { readAt: serverTimestamp() })))
      .catch((issue) => setMessageError(userError(issue)));
  }, [messages, user.uid]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function sendMessage(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!selectedContact || !text || sending) return;
    setSending(true);
    setMessageError('');
    const messageRef = doc(collection(db, 'chatMessages'));
    const conversationId = chatConversationId(user.uid, selectedContact.id);
    const succeeded = await onRun(async () => {
      await sendChatMessage({
        senderId: user.uid,
        senderName: profile.name || user.email,
        recipientId: selectedContact.id,
        text,
        messageId: messageRef.id,
      });
    }, undefined, {
      action: 'send', entity: 'chat', entityId: conversationId, sourceScreen: 'chat',
      summary: `Enviou uma mensagem para ${selectedContact.name}.`,
    });
    if (succeeded) {
      setDraft('');
      try {
        const [nextConversations, nextMessages] = await Promise.all([
          refreshConversations(),
          refreshMessages(conversationId),
        ]);
        setConversations(nextConversations);
        setMessages(nextMessages.sort((left, right) => timeValue(left.createdAt) - timeValue(right.createdAt)));
        setMessageError('');
      } catch (issue) {
        setMessageError(userError(issue));
      }
    }
    setSending(false);
  }

  const selectedConversation = conversations.find((item) => item.id === currentConversationId);
  return <>
    <div className="action-row"><div><h2>Chat da equipe</h2><p className="muted">Converse individualmente com os usuários autorizados ao chat.</p></div></div>
    <div className="quote-info chat-internal-note"><MessageCircle size={18} /><span>{demoMode
      ? 'Modo demonstração: as mensagens ficam salvas somente neste navegador.'
      : 'As mensagens são gravadas no banco de dados e sincronizadas com os usuários autorizados ao chat.'}</span></div>
    {contactError && <p className="error-text chat-error">{contactError}</p>}
    {messageError && <p className="error-text chat-error" role="alert">{messageError}</p>}
    <section className="chat-layout">
      <aside className="panel chat-contact-panel"><div className="panel-heading"><div><h2>Usuários</h2><p className="muted">{contacts.length} disponíveis</p></div></div>
        <div className="chat-contact-list">{contacts.map((contact) => {
          const conversationId = chatConversationId(user.uid, contact.id);
          const conversation = conversations.find((item) => item.id === conversationId);
          const hasUnread = unreadMessages.some((message) => message.senderId === contact.id);
          const isOnline = onlineUserIds.includes(contact.id);
          return <button key={contact.id} className={`chat-contact ${selectedContactId === contact.id ? 'selected' : ''}`} onClick={() => setSelectedContactId(contact.id)}>
            <span className="chat-contact-avatar"><span className="avatar">{contact.name.charAt(0).toUpperCase()}</span>{isOnline && <span className="chat-presence-dot" role="img" aria-label="Online" title="Online" />}</span>
            <span className="chat-contact-text"><strong>{contact.name}</strong><small>{conversation?.lastMessage || 'Iniciar conversa'}</small></span>
            {hasUnread && <span className="chat-unread-dot" role="img" aria-label="Mensagem não lida" title="Mensagem não lida" />}
          </button>;
        })}{!contacts.length && <div className="empty-state"><Users size={24} /><p>Nenhum usuário autorizado ao chat.</p></div>}</div>
      </aside>
      <section className="panel chat-thread">
        {selectedContact ? <>
          <header className="chat-thread-header"><span className="chat-thread-avatar"><span className="avatar">{selectedContact.name.charAt(0).toUpperCase()}</span>{selectedContactOnline && <span className="chat-presence-dot" role="img" aria-label="Online" title="Online" />}</span><div><strong>{selectedContact.name}</strong><small className={selectedContactOnline ? 'chat-online-label' : ''}>{selectedContactOnline ? 'Online' : selectedConversation ? 'Conversa individual' : 'Nova conversa'}</small></div></header>
          <div className="chat-message-list">{messages.map((message) => {
            const ownMessage = message.senderId === user.uid;
            return <article className={`chat-message ${ownMessage ? 'own' : ''}`} key={message.id}>
              <p>{message.text}</p><div className="chat-message-meta"><time>{dateTimeLabel(message.createdAt)}</time>{ownMessage && message.readAt && <CheckCheck size={14} aria-label="Lida no sistema" />}</div>
            </article>;
          })}{!messages.length && <div className="empty-state"><MessageCircle size={25} /><p>Envie a primeira mensagem para iniciar a conversa.</p></div>}<div ref={bottomRef} />
          </div>
          <form className="chat-compose" onSubmit={sendMessage}><textarea aria-label="Mensagem" value={draft} onChange={(event) => setDraft(event.currentTarget.value)} maxLength="2000" placeholder="Escreva uma mensagem…" /><button className="primary-button" disabled={!draft.trim() || sending}><Send size={16} />{sending ? 'Enviando…' : 'Enviar'}</button></form>
        </> : <div className="empty-state chat-no-selection"><MessageCircle size={28} /><p>Selecione um usuário para abrir uma conversa.</p></div>}
      </section>
    </section>
  </>;
}

function DreExpensesPage({ dreReports, activeDreReport, activeDreReportId, onRun, user }) {
  const [pendingImport, setPendingImport] = useState(null);
  const [draftAccounts, setDraftAccounts] = useState([]);
  const [parsing, setParsing] = useState(false);
  const [importError, setImportError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setDraftAccounts(activeDreReport?.accounts || []);
  }, [activeDreReport?.id]);

  async function inspectFile(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setImportError('');
    setPendingImport(null);
    setParsing(true);
    try {
      const parsed = await parseDreFile(file);
      setPendingImport({ file, ...parsed });
    } catch (issue) {
      setImportError(issue.message || 'Não foi possível ler o arquivo DRE.');
    } finally {
      setParsing(false);
      input.value = '';
    }
  }

  async function importReport() {
    if (!pendingImport || saving) return;
    setSaving(true);
    const reportRef = doc(collection(db, 'dreReports'));
    let attachmentSaved = false;
    let attachmentPath = '';
    await onRun(async () => {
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
    }, undefined, { action: 'import', entity: 'dre', entityId: reportRef.id, sourceScreen: 'despesas', summary: `Importou o DRE ${pendingImport.file.name} (${pendingImport.months[0]} a ${pendingImport.months[pendingImport.months.length - 1]}).` });
    setSaving(false);
  }

  async function selectActiveReport(event) {
    const reportId = event.currentTarget.value;
    await onRun(() => setDoc(doc(db, 'dreSettings', 'active'), { reportId }), undefined, { action: 'select', entity: 'dre', entityId: reportId, sourceScreen: 'despesas', summary: reportId ? 'Selecionou o DRE usado no rateio.' : 'Removeu o DRE ativo do rateio.' });
  }

  function changeAccount(code, change) {
    setDraftAccounts((current) => current.map((account) => account.code === code ? { ...account, ...change } : account));
  }

  function changeAccountType(account, type) {
    changeAccount(account.code, {
      type,
      includedInAllocation: type === 'indirect' ? (account.type === 'indirect' ? account.includedInAllocation : true) : false,
    });
  }

  async function saveClassifications() {
    if (!activeDreReport) return;
    await onRun(() => updateDoc(doc(db, 'dreReports', activeDreReport.id), { accounts: draftAccounts }), undefined, { action: 'classify', entity: 'dre', entityId: activeDreReport.id, sourceScreen: 'despesas', summary: `Atualizou a classificação de contas do DRE ${activeDreReport.attachmentName}.` });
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

  const sortedReports = dreReports.slice().sort((left, right) => timeValue(right.createdAt) - timeValue(left.createdAt));
  const directMonthly = sumDreAccounts(activeDreReport?.accounts, (account) => account.type === 'direct');
  const indirectMonthly = sumDreAccounts(activeDreReport?.accounts, (account) => account.type === 'indirect');
  const allocatedMonthly = sumDreAccounts(activeDreReport?.accounts, (account) => account.type === 'indirect' && account.includedInAllocation);
  return <>
    <div className="action-row"><div><h2>Controle de despesas diretas e indiretas</h2><p className="muted">Importe o DRE da contabilidade, revise as classificações e consulte as médias mensais.</p></div><label className="secondary-button file-picker"><Upload size={16} />{parsing ? 'Lendo arquivo…' : 'Anexar DRE (PDF ou CSV)'}<input type="file" accept=".pdf,.csv,application/pdf,text/csv" onChange={inspectFile} disabled={parsing || saving} /></label></div>
    <div className="cost-note"><FileText size={19} /><p>O sistema sugere despesas diretas pelas contas 5.1 e 5.3.01 e indiretas pelas contas 5.3.03 e 5.7. Revise as sugestões antes de salvar. Subtotais são ignorados; somente um DRE selecionado é usado no rateio. O arquivo original é preservado para download.</p></div>
    {importError && <div className="stock-import-errors dre-import-error"><strong>Não foi possível importar o DRE.</strong><p>{importError}</p></div>}
    {pendingImport && <section className="panel table-panel"><div className="panel-heading"><div><h2>Revisão do arquivo</h2><p className="muted">{pendingImport.file.name} · {pendingImport.months.length} meses · {pendingImport.accounts.length} contas detalhadas</p></div><div className="button-group"><button className="secondary-button" onClick={() => setPendingImport(null)}>Cancelar</button><button className="primary-button" onClick={importReport} disabled={saving}>{saving ? 'Salvando…' : 'Importar DRE'}</button></div></div>
      <div className="table-wrap dre-review-table"><table><thead><tr><th>Conta</th><th>Descrição</th><th>Média mensal</th><th>Classificação sugerida / editável</th><th>Ratear</th></tr></thead><tbody>
        {pendingImport.accounts.map((account) => <tr key={account.code}><td>{account.code}</td><td><strong>{account.name}</strong></td><td>{money(account.monthlyAverage)}</td><td><select aria-label={`Classificação de ${account.name}`} value={account.type} onChange={(event) => {
          const type = event.currentTarget.value;
          setPendingImport((current) => ({ ...current, accounts: current.accounts.map((item) => item.code === account.code ? { ...item, type, includedInAllocation: type === 'indirect' ? (item.type === 'indirect' ? item.includedInAllocation : true) : false } : item) }));
        }}><option value="direct">Direta</option><option value="indirect">Indireta</option><option value="excluded">Não classificar</option></select></td><td>{account.type === 'indirect' ? <label className="check-label"><input type="checkbox" checked={account.includedInAllocation} onChange={(event) => {
          const includedInAllocation = event.currentTarget.checked;
          setPendingImport((current) => ({ ...current, accounts: current.accounts.map((item) => item.code === account.code ? { ...item, includedInAllocation } : item) }));
        }} /> Sim</label> : '—'}</td></tr>)}
      </tbody></table></div>
    </section>}
    <div className="metric-grid dre-metric-grid">
      <article className="metric-card"><div className="metric-icon blue"><CircleDollarSign size={19} /></div><p>Despesas diretas / mês</p><strong>{money(directMonthly)}</strong><small>{activeDreReport ? `${activeDreReport.periodStart} a ${activeDreReport.periodEnd}` : 'Nenhum DRE selecionado'}</small></article>
      <article className="metric-card"><div className="metric-icon violet"><CircleDollarSign size={19} /></div><p>Despesas indiretas / mês</p><strong>{money(indirectMonthly)}</strong><small>Contas classificadas como indiretas</small></article>
      <article className="metric-card"><div className="metric-icon green"><BadgeDollarSign size={19} /></div><p>Incluído no rateio / mês</p><strong>{money(allocatedMonthly)}</strong><small>Distribuído nos custos dos produtos</small></article>
      <article className="metric-card"><div className="metric-icon amber"><FileText size={19} /></div><p>Relatórios importados</p><strong>{dreReports.length}</strong><small>Arquivos originais preservados</small></article>
    </div>
    <section className="panel dre-active-panel"><div><h2>DRE usado nos custos</h2><p className="muted">Apenas o relatório selecionado compõe as despesas indiretas nos custos dos produtos.</p></div><Field label="Relatório ativo"><select value={activeDreReportId} onChange={selectActiveReport}><option value="">Nenhum relatório selecionado</option>{sortedReports.map((report) => <option key={report.id} value={report.id}>{report.attachmentName} · {report.periodStart} a {report.periodEnd}</option>)}</select></Field></section>
    {activeDreReport && <section className="panel table-panel"><div className="panel-heading"><div><h2>Classificação das contas do DRE</h2><p className="muted">Altere a classificação ou desmarque o rateio e salve as alterações.</p></div><button className="primary-button" onClick={saveClassifications}>Salvar classificações</button></div>
      <div className="table-wrap dre-review-table"><table><thead><tr><th>Conta</th><th>Descrição</th><th>Média mensal</th><th>Classificação</th><th>Ratear no custo</th></tr></thead><tbody>
        {draftAccounts.map((account) => <tr key={account.code}><td>{account.code}</td><td><strong>{account.name}</strong></td><td>{money(account.monthlyAverage)}</td><td><select aria-label={`Classificação de ${account.name}`} value={account.type} onChange={(event) => changeAccountType(account, event.currentTarget.value)}><option value="direct">Direta</option><option value="indirect">Indireta</option><option value="excluded">Não classificar</option></select></td><td>{account.type === 'indirect' ? <label className="check-label"><input type="checkbox" checked={Boolean(account.includedInAllocation)} onChange={(event) => changeAccount(account.code, { includedInAllocation: event.currentTarget.checked })} /> Sim</label> : '—'}</td></tr>)}
      </tbody></table></div>
    </section>}
    <section className="panel table-panel"><div className="panel-heading"><div><h2>Histórico de DREs</h2><p className="muted">Arquivos anexados e períodos importados.</p></div></div><div className="table-wrap"><table><thead><tr><th>Arquivo</th><th>Período</th><th>Contas</th><th>Importado em</th><th>Uso</th><th>Original</th></tr></thead><tbody>
      {sortedReports.map((report) => <tr key={report.id}><td><strong>{report.attachmentName}</strong></td><td>{report.periodStart} a {report.periodEnd}</td><td>{report.accounts?.length || 0}</td><td>{dateLabel(report.createdAt)}</td><td>{report.id === activeDreReportId ? <span className="regular-tag">Ativo</span> : 'Histórico'}</td><td><button className="secondary-button" onClick={() => downloadOriginal(report)}><Download size={15} /> Baixar</button></td></tr>)}
    </tbody></table>{!sortedReports.length && <div className="empty-state"><FileText size={26} /><p>Nenhum DRE importado.</p></div>}</div></section>
  </>;
}

function SalesTable({ sales, empty = 'Nenhum registro.', onChat, canChatShare = false }) {
  if (!sales.length) return <div className="empty-state"><ShoppingCart size={26} /><p>{empty}</p></div>;
  return <div className="table-wrap"><table><thead><tr><th>Produto</th><th>Cliente</th><th>Data</th><th>Qtd.</th><th>Valor unitário</th><th>Total</th><th>Observação</th>{canChatShare && <th>Ações</th>}</tr></thead><tbody>
    {sales.map((sale) => <tr key={sale.id}><td><strong>{sale.productName}</strong></td><td>{sale.customer || '—'}</td><td>{dateLabel(sale.createdAt || sale.soldAt)}</td><td>{sale.quantity}</td><td>{money(sale.unitPrice)}</td><td><strong>{money(sale.total)}</strong></td><td>{Number(sale.unitPrice) < Number(sale.unitCost) ? <span className="below-tag" title={sale.justification}>Abaixo do custo · {sale.justification}</span> : <span className="regular-tag">Dentro do custo</span>}</td>{canChatShare && <td><button type="button" className="secondary-button sales-chat-button" onClick={() => onChat(sale)}><MessageCircle size={14} /> Chat</button></td>}</tr>)}
  </tbody></table></div>;
}

function ProductsPage({ products, materials = [], expenses, onRun, activeDreReport, user, profile, hideProductCatalog = false }) {
  const [newProductDraft, setNewProductDraft] = useState(readProductDraft);
  const [modal, setModal] = useState(() => sessionStorage.getItem(productDraftStorageKey) !== null);
  const [expenseModal, setExpenseModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [editingExpense, setEditingExpense] = useState(null);
  const dreAccounts = activeDreReport?.accounts || [];
  const allocatedExpenses = expenses.filter((item) => item.includedInAllocation).reduce((sum, item) => sum + Number(item.amount || 0), 0)
    + dreAccounts.filter((item) => item.type === 'indirect' && item.includedInAllocation).reduce((sum, item) => sum + Number(item.monthlyAverage || 0), 0);
  function openNewProductModal() {
    setEditingProduct(null);
    sessionStorage.setItem(productDraftStorageKey, JSON.stringify(newProductDraft));
    setModal(true);
  }
  function closeProductModal() {
    if (!editingProduct) {
      sessionStorage.removeItem(productDraftStorageKey);
      setNewProductDraft(emptyProductDraft());
    }
    setModal(false);
    setEditingProduct(null);
  }
  function persistNewProductDraft(event) {
    const data = new FormData(event.currentTarget);
    const draft = Object.fromEntries(data.entries());
    draft.rateioEnabled = data.get('rateioEnabled') === 'on';
    sessionStorage.setItem(productDraftStorageKey, JSON.stringify(draft));
    setNewProductDraft(draft);
  }
  async function saveProduct(event) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    const details = { name: String(data.get('name')).trim(), sku: String(data.get('sku')).trim(), description: String(data.get('description')).trim(), purchaseCost: asNumber(data.get('purchaseCost')), laborCost: asNumber(data.get('laborCost')), packagingCost: asNumber(data.get('packagingCost')), otherCost: asNumber(data.get('otherCost')), monthlyVolume: Math.max(1, asNumber(data.get('monthlyVolume'))), rateioEnabled: data.get('rateioEnabled') === 'on', margin: Math.max(0, asNumber(data.get('margin'))) };
    await onRun(async () => {
      if (editingProduct) {
        await updateDoc(doc(db, 'products', editingProduct.id), details);
        setModal(false);
        setEditingProduct(null);
        return;
      }
      const product = { ...details, stock: Math.max(0, asNumber(data.get('stock'))), createdAt: serverTimestamp() };
      const batch = writeBatch(db);
      const productRef = doc(collection(db, 'products'));
      batch.set(productRef, product);
      if (product.stock > 0) {
        const movementRef = doc(collection(db, 'stockMovements'));
        batch.set(movementRef, { productId: productRef.id, productName: product.name, type: 'in', quantity: product.stock, reason: 'Estoque inicial', createdAt: serverTimestamp(), createdBy: user.uid, createdByName: profile?.name || user.email });
      }
      await batch.commit();
      sessionStorage.removeItem(productDraftStorageKey);
      setNewProductDraft(emptyProductDraft());
      setModal(false);
    }, undefined, { action: editingProduct ? 'update' : 'create', entity: 'product', entityId: editingProduct?.id, sourceScreen: 'produtos', summary: `${editingProduct ? 'Atualizou' : 'Cadastrou'} o produto "${details.name}".` });
  }
  async function saveExpense(event) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    const expense = { name: String(data.get('name')).trim(), amount: asNumber(data.get('amount')), includedInAllocation: data.get('includedInAllocation') === 'on' };
    await onRun(async () => {
      if (editingExpense) await updateDoc(doc(db, 'expenses', editingExpense.id), expense);
      else await addDoc(collection(db, 'expenses'), { ...expense, createdAt: serverTimestamp() });
      setExpenseModal(false);
      setEditingExpense(null);
    }, undefined, { action: editingExpense ? 'update' : 'create', entity: 'expense', entityId: editingExpense?.id, sourceScreen: 'produtos', summary: `${editingExpense ? 'Atualizou' : 'Cadastrou'} a despesa "${expense.name}".` });
  }
  async function removeProduct(product) {
    if (Number(product.stock) > 0) { await onRun(async () => { throw new Error('Zere o estoque antes de excluir este produto.'); }); return; }
    if (!window.confirm(`Excluir ${product.name}?`)) return;
    await onRun(() => deleteDoc(doc(db, 'products', product.id)), undefined, { action: 'delete', entity: 'product', entityId: product.id, sourceScreen: 'produtos', summary: `Excluiu o produto "${product.name}".` });
  }
  async function toggleExpense(expense) { await onRun(() => updateDoc(doc(db, 'expenses', expense.id), { includedInAllocation: !expense.includedInAllocation }), undefined, { action: 'allocation', entity: 'expense', entityId: expense.id, sourceScreen: 'produtos', summary: `${expense.includedInAllocation ? 'Removeu' : 'Incluiu'} "${expense.name}" do rateio.` }); }
  async function removeExpense(expense) {
    if (!window.confirm(`Excluir a despesa "${expense.name}"?`)) return;
    await onRun(() => deleteDoc(doc(db, 'expenses', expense.id)), undefined, { action: 'delete', entity: 'expense', entityId: expense.id, sourceScreen: 'produtos', summary: `Excluiu a despesa "${expense.name}".` });
  }
  const updatedProducts = products.map((product) => ({ ...product, unitCost: productCost(product, products, expenses, activeDreReport, materials) }));
  return <>{hideProductCatalog
    ? <div className="action-row"><div><h2>Custos operacionais e indiretos</h2><p className="muted">Despesas usadas no rateio dos custos dos produtos acabados.</p></div><button className="secondary-button" onClick={() => { setEditingExpense(null); setExpenseModal(true); }}><CircleDollarSign size={16} /> Despesas indiretas</button></div>
    : <div className="action-row"><div><h2>Produtos cadastrados</h2><p className="muted">Composição do custo unitário e despesas rateadas.</p></div><div className="button-group"><button className="secondary-button" onClick={() => { setEditingExpense(null); setExpenseModal(true); }}><CircleDollarSign size={16} /> Despesas indiretas</button><button className="primary-button" onClick={openNewProductModal}><Plus size={17} /> Novo produto</button></div></div>}
    {!hideProductCatalog && <><div className="cost-note"><BadgeDollarSign size={19} /><p><strong>Como funciona o rateio:</strong> despesas manuais selecionadas e contas indiretas habilitadas do DRE são distribuídas entre os produtos habilitados, proporcionalmente ao custo direto mensal estimado (custo direto × volume mensal). O custo unitário inclui a parcela alocada. Contas diretas do DRE ficam visíveis para conferência e não são somadas automaticamente aos custos cadastrados por produto.</p></div>
    <section className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>Produto</th><th>Estoque</th><th>Composição direta</th><th>Rateio / un.</th><th>Custo unitário</th><th>Preço sugerido</th><th></th></tr></thead><tbody>
      {updatedProducts.map((item) => { const share = Number(item.unitCost) - directCost(item, materials); return <tr key={item.id}><td><strong>{item.name}</strong><small className="table-sub">{item.sku || 'Sem código'}</small></td><td>{item.stock} un.</td><td>{money(directCost(item, materials))}</td><td>{item.rateioEnabled ? money(share) : '—'}</td><td><strong>{money(item.unitCost)}</strong></td><td><span className="price-pill">{money(Number(item.unitCost) * (1 + Number(item.margin || 0) / 100))}</span></td><td><div className="button-group"><button className="icon-button" title="Editar produto" aria-label={`Editar ${item.name}`} onClick={() => { setEditingProduct(item); setModal(true); }}><Pencil size={15} /></button><button className="text-button danger-text" onClick={() => removeProduct(item)}>Excluir</button></div></td></tr>; })}
    </tbody></table>{!products.length && <div className="empty-state"><Package size={26} /><p>Cadastre seu primeiro produto para compor os custos.</p></div>}</div></section></>}
    <section className="panel expense-panel"><div className="panel-heading"><div><h2>Despesas indiretas</h2><p className="muted">Despesas manuais e valores indiretos do DRE selecionados para rateio.</p></div><strong className="expense-total">{money(allocatedExpenses)} <small>média mensal incluída no rateio</small></strong></div>
      {expenses.length ? <div className="expense-list">{expenses.map((expense) => <div className="expense-row" key={expense.id}><div><strong>{expense.name}</strong><small>{expense.includedInAllocation ? 'Rateio ativo' : 'Fora do rateio'}</small></div><strong>{money(expense.amount)}</strong><button className={`switch ${expense.includedInAllocation ? 'on' : ''}`} onClick={() => toggleExpense(expense)} aria-label="Alternar inclusão no rateio"><span /></button><button className="icon-button" title="Editar despesa" aria-label={`Editar ${expense.name}`} onClick={() => { setEditingExpense(expense); setExpenseModal(true); }}><Pencil size={14} /></button><button className="icon-button danger-text" title="Excluir despesa" aria-label={`Excluir ${expense.name}`} onClick={() => removeExpense(expense)}><X size={15} /></button></div>)}</div> : <p className="muted">Nenhuma despesa cadastrada.</p>}
    </section>
    <section className="panel table-panel"><div className="panel-heading"><div><h2>Despesas do DRE</h2><p className="muted">{activeDreReport ? `${activeDreReport.attachmentName} · ${activeDreReport.periodStart} a ${activeDreReport.periodEnd} · médias mensais` : 'Importe um DRE na tela Despesas e DRE para consultar os valores aqui.'}</p></div></div>
      {dreAccounts.length ? <div className="table-wrap dre-product-table"><table><thead><tr><th>Conta</th><th>Despesa</th><th>Classificação</th><th>Média mensal</th><th>Rateio</th></tr></thead><tbody>
        {dreAccounts.map((account) => <tr key={account.code}><td>{account.code}</td><td><strong>{account.name}</strong></td><td>{dreTypeLabel(account.type)}</td><td>{money(account.monthlyAverage)}</td><td>{account.type === 'indirect' && account.includedInAllocation ? <span className="regular-tag">Incluída</span> : '—'}</td></tr>)}
      </tbody></table></div> : <p className="muted dre-empty">{activeDreReport ? 'O relatório ativo não contém contas detalhadas.' : 'Nenhum DRE selecionado para consulta.'}</p>}
    </section>
    {modal && !hideProductCatalog && <Modal title={editingProduct ? 'Editar produto e custos' : 'Cadastrar produto'} onClose={closeProductModal} closeOnBackdrop={Boolean(editingProduct)} hideCloseButton={!editingProduct}><form className="modal-form" onSubmit={saveProduct} onChange={!editingProduct ? persistNewProductDraft : undefined}>
      <Field label="Nome do produto"><input name="name" required defaultValue={editingProduct ? editingProduct.name || '' : newProductDraft.name} /></Field><div className="field-grid"><Field label="Código / SKU"><input name="sku" defaultValue={editingProduct ? editingProduct.sku || '' : newProductDraft.sku} /></Field>{!editingProduct && <Field label="Estoque inicial (un.)"><input name="stock" type="number" min="0" step="1" defaultValue={newProductDraft.stock} required /></Field>}</div>
      <Field label="Descrição"><input name="description" defaultValue={editingProduct ? editingProduct.description || '' : newProductDraft.description} /></Field><div className="form-section-label">Composição do custo unitário</div>
      <div className="field-grid two"><Field label="Matéria-prima / compra (R$)"><input name="purchaseCost" type="number" min="0" step="0.01" defaultValue={editingProduct ? editingProduct.purchaseCost ?? 0 : newProductDraft.purchaseCost} /></Field><Field label="Mão de obra (R$)"><input name="laborCost" type="number" min="0" step="0.01" defaultValue={editingProduct ? editingProduct.laborCost ?? 0 : newProductDraft.laborCost} /></Field><Field label="Embalagem (R$)"><input name="packagingCost" type="number" min="0" step="0.01" defaultValue={editingProduct ? editingProduct.packagingCost ?? 0 : newProductDraft.packagingCost} /></Field><Field label="Outros custos diretos (R$)"><input name="otherCost" type="number" min="0" step="0.01" defaultValue={editingProduct ? editingProduct.otherCost ?? 0 : newProductDraft.otherCost} /></Field></div>
      <div className="field-grid"><Field label="Volume mensal estimado (un.)"><input name="monthlyVolume" type="number" min="1" step="1" defaultValue={editingProduct ? editingProduct.monthlyVolume ?? 100 : newProductDraft.monthlyVolume} required /></Field><Field label="Margem desejada (%)"><input name="margin" type="number" min="0" step="0.1" defaultValue={editingProduct ? editingProduct.margin ?? 30 : newProductDraft.margin} /></Field></div>
      <label className="check-label"><input name="rateioEnabled" type="checkbox" defaultChecked={editingProduct ? editingProduct.rateioEnabled : newProductDraft.rateioEnabled} /> Incluir despesas rateadas no custo</label><div className="modal-actions"><button type="button" className="secondary-button" onClick={closeProductModal}>Cancelar</button><button className="primary-button"><Plus size={16} /> {editingProduct ? 'Salvar alterações' : 'Salvar produto'}</button></div>
    </form></Modal>}
    {expenseModal && <Modal title={editingExpense ? 'Editar despesa indireta' : 'Adicionar despesa indireta'} onClose={() => { setExpenseModal(false); setEditingExpense(null); }}><form className="modal-form" onSubmit={saveExpense}><p className="muted">Informe o valor mensal. Você poderá habilitar ou desabilitar o rateio na lista.</p><Field label="Descrição da despesa"><input name="name" placeholder="Ex.: aluguel, energia, contabilidade" required defaultValue={editingExpense?.name || ''} /></Field><Field label="Valor mensal (R$)"><input name="amount" type="number" min="0.01" step="0.01" required defaultValue={editingExpense?.amount ?? ''} /></Field><label className="check-label"><input name="includedInAllocation" type="checkbox" defaultChecked={editingExpense ? editingExpense.includedInAllocation : true} /> Incluir no rateio de custos</label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => { setExpenseModal(false); setEditingExpense(null); }}>Cancelar</button><button className="primary-button"><Plus size={16} /> {editingExpense ? 'Salvar alterações' : 'Salvar despesa'}</button></div></form></Modal>}
  </>;
}

function directCost(product, materials = []) {
  if (product.composition) {
    const compositionMaterials = Array.isArray(product.composition.materials) ? product.composition.materials : [];
    const compositionCosts = Array.isArray(product.composition.costs) ? product.composition.costs : [];
    const materialCost = compositionMaterials.reduce((sum, row) => {
      const material = materials.find((item) => item.id === row?.materialId);
      return sum + (Number(row?.quantity) || 0) * Number(material?.unitCost ?? row?.unitCost ?? 0);
    }, 0);
    const otherCosts = compositionCosts.reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);
    return materialCost + otherCosts;
  }
  return ['purchaseCost', 'laborCost', 'packagingCost', 'otherCost'].reduce((sum, key) => sum + (Number(product[key]) || 0), 0);
}

function productCost(product, products, expenses, dreReport, materials = []) {
  const baseCost = directCost(product, materials);
  if (product.status === 'inactive' || product.status === 'draft'
    || !product.rateioEnabled || Number(product.monthlyVolume) <= 0) return baseCost;
  const manualExpenses = expenses.filter((item) => item.includedInAllocation).reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const dreExpenses = (dreReport?.accounts || [])
    .filter((item) => item.type === 'indirect' && item.includedInAllocation)
    .reduce((sum, item) => sum + (Number(item.monthlyAverage) || 0), 0);
  const totalExpenses = manualExpenses + dreExpenses;
  const totalWeight = products.filter((item) => item.status !== 'inactive' && item.status !== 'draft' && item.rateioEnabled && Number(item.monthlyVolume) > 0)
    .reduce((sum, item) => sum + directCost(item, materials) * Number(item.monthlyVolume), 0);
  return baseCost + (totalWeight > 0 ? totalExpenses * baseCost / totalWeight : 0);
}

const STOCK_IMPORT_CHUNK_SIZE = 200;
const STOCK_REPORT_PRODUCT_CHUNK_SIZE = 200;
const STOCK_REPORT_MOVEMENT_CHUNK_SIZE = 400;

function StockPage({ products, materials = [], materialMovements = [], expenses, movements, stockReportMovements, stockReportProducts, onRun, user, profile, activeDreReport }) {
  const [modal, setModal] = useState(false);
  const [manualProductModal, setManualProductModal] = useState(false);
  const [stockProductDetail, setStockProductDetail] = useState(null);
  const [stockReportProductDetail, setStockReportProductDetail] = useState(null);
  const [stockProductPickerOpen, setStockProductPickerOpen] = useState(false);
  const [stockProductPickerId, setStockProductPickerId] = useState('');
  const [stockProductPickerType, setStockProductPickerType] = useState('catalog');
  const [deleteProductCandidate, setDeleteProductCandidate] = useState(null);
  const [summaryPeriod, setSummaryPeriod] = useState('month');
  const [customPeriodStart, setCustomPeriodStart] = useState(`${dateOnlyValue(new Date()).slice(0, 7)}-01`);
  const [customPeriodEnd, setCustomPeriodEnd] = useState(dateOnlyValue(new Date()));
  const [materialFilter, setMaterialFilter] = useState('');
  const [materialCategoryFilter, setMaterialCategoryFilter] = useState('');
  const [materialStatusFilter, setMaterialStatusFilter] = useState('');
  const [materialMonthFilter, setMaterialMonthFilter] = useState('');
  const [materialMovementTypeFilter, setMaterialMovementTypeFilter] = useState('');
  const [importModal, setImportModal] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importRows, setImportRows] = useState([]);
  const [importSource, setImportSource] = useState('file');
  const [ignoredErpRows, setIgnoredErpRows] = useState(0);
  const [importError, setImportError] = useState('');
  const [importStatus, setImportStatus] = useState('');
  const [importProgress, setImportProgress] = useState('');
  const [completedProductIds, setCompletedProductIds] = useState([]);
  const [importBusy, setImportBusy] = useState(false);
  const [reportModal, setReportModal] = useState(false);
  const [reportFile, setReportFile] = useState(null);
  const [reportData, setReportData] = useState(null);
  const [reportProductCounts, setReportProductCounts] = useState({ new: 0, updated: 0 });
  const [reportMaterialCounts, setReportMaterialCounts] = useState({ new: 0, updated: 0 });
  const [reportError, setReportError] = useState('');
  const [reportStatus, setReportStatus] = useState('');
  const [reportProgress, setReportProgress] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const fileInput = useRef(null);
  const erpFileInput = useRef(null);
  const reportFileInput = useRef(null);
  const [reportMovementFilter, setReportMovementFilter] = useState('');
  const [reportCodeFilter, setReportCodeFilter] = useState('');
  const [reportOriginFilter, setReportOriginFilter] = useState('');
  const [reportProductFilter, setReportProductFilter] = useState('');
  const [reportDateFrom, setReportDateFrom] = useState('');
  const [reportDateTo, setReportDateTo] = useState('');
  const [movementTypeFilter, setMovementTypeFilter] = useState('');
  const [movementValueFrom, setMovementValueFrom] = useState('');
  const [movementValueTo, setMovementValueTo] = useState('');
  const importPlan = planStockImport(products, importRows);
  const completedProducts = new Set(completedProductIds);
  const remainingGroups = importPlan.groups.filter((group) => !completedProducts.has(group.product.id));
  const completedLineCount = importPlan.groups
    .filter((group) => completedProducts.has(group.product.id))
    .reduce((sum, group) => sum + group.lineCount, 0);
  const previewGroups = importPlan.groups.slice(0, 100);
  const reportProductByCode = useMemo(
    () => new Map(stockReportProducts.map((item) => [item.code, item])),
    [stockReportProducts],
  );
  const productNameBySku = useMemo(
    () => new Map(products.filter((item) => item.sku).map((item) => [item.sku, item.name])),
    [products],
  );
  const productIdBySku = useMemo(
    () => new Map(products.filter((item) => item.sku).map((item) => [item.sku, item.id])),
    [products],
  );
  const productIdByName = useMemo(
    () => new Map(products.filter((item) => item.name).map((item) => [String(item.name).trim().toLocaleLowerCase('pt-BR'), item.id])),
    [products],
  );
  const productById = useMemo(() => new Map(products.map((item) => [item.id, item])), [products]);
  const materialById = useMemo(() => new Map(materials.map((item) => [item.id, item])), [materials]);
  const allMovements = useMemo(() => [
    ...movements.map((item) => {
      const product = productById.get(item.productId);
      const isEntry = item.type === 'in';
      return {
        id: `manual-${item.id}`,
        sourceType: 'Manual',
        productId: item.productId || productIdByName.get(String(item.productName || '').trim().toLocaleLowerCase('pt-BR')),
        movementType: isEntry ? 'in' : 'out',
        date: dateFilterValue(item.createdAt),
        sortValue: timeValue(item.createdAt),
        code: product?.sku || '',
        productName: item.productName || product?.name || '',
        origin: item.reason || (item.type === 'sale' ? 'Venda realizada' : ''),
        purpose: '',
        document: '',
        entryQuantity: isEntry ? Number(item.quantity) || 0 : 0,
        entryValue: null,
        exitQuantity: isEntry ? 0 : Number(item.quantity) || 0,
        exitValue: null,
        balanceQuantity: null,
      };
    }),
    ...stockReportMovements.map((item) => {
      const hasEntry = Number(item.entryQuantity) > 0;
      const productName = reportProductByCode.get(item.productCode)?.description
        || productNameBySku.get(item.productCode)
        || '';
      return {
        ...item,
        id: `import-${item.id}`,
        sourceType: 'Importação',
        productId: productIdBySku.get(item.productCode)
          || productIdByName.get(productName.trim().toLocaleLowerCase('pt-BR')),
        movementType: hasEntry ? 'in' : 'out',
        code: item.productCode,
        productName,
        origin: item.origin || '',
        sortValue: new Date(`${item.date}T00:00:00`).getTime(),
      };
    }),
    ...materialMovements.map((item) => {
      const material = materialById.get(item.materialId);
      const isEntry = item.type === 'in';
      const isExit = item.type === 'out';
      return {
        id: `material-${item.id}`,
        sourceType: item.type === 'create' ? 'Cadastro' : item.type === 'import' ? 'Importação' : 'Material',
        materialMovement: true,
        movementType: item.type,
        date: dateFilterValue(item.createdAt),
        sortValue: timeValue(item.createdAt),
        code: material?.sku || '',
        productName: item.materialName || material?.name || '',
        origin: item.reason || '',
        purpose: '',
        document: '',
        entryQuantity: isEntry ? Number(item.quantity) || 0 : 0,
        entryValue: null,
        exitQuantity: isExit ? Number(item.quantity) || 0 : 0,
        exitValue: null,
        balanceQuantity: item.type === 'import' ? Number(item.quantity) || 0 : null,
        quantityUnit: material?.unit || '',
      };
    }),
  ], [movements, stockReportMovements, materialMovements, productById, materialById, productIdByName, productIdBySku, reportProductByCode, productNameBySku]);
  const filteredMovements = useMemo(() => {
    const movementTerm = reportMovementFilter;
    const codeTerm = reportCodeFilter.trim().toLocaleLowerCase('pt-BR');
    const originTerm = reportOriginFilter.trim().toLocaleLowerCase('pt-BR');
    const productTerm = reportProductFilter.trim().toLocaleLowerCase('pt-BR');
    const minValue = movementValueFrom === '' ? null : Number(movementValueFrom);
    const maxValue = movementValueTo === '' ? null : Number(movementValueTo);
    return allMovements.filter((item) => {
      const movementAmount = item.movementType === 'in' ? item.entryValue : item.exitValue;
      return (!movementTerm || item.movementType === movementTerm)
        && (!movementTypeFilter || item.sourceType === movementTypeFilter)
        && (!codeTerm || String(item.code || '').toLocaleLowerCase('pt-BR').includes(codeTerm))
        && (!originTerm || `${item.origin || ''} ${item.purpose || ''}`.toLocaleLowerCase('pt-BR').includes(originTerm))
        && (!productTerm || item.productName.toLocaleLowerCase('pt-BR').includes(productTerm))
        && (!reportDateFrom || item.date >= reportDateFrom)
        && (!reportDateTo || item.date <= reportDateTo)
        && ((minValue === null && maxValue === null)
          || (movementAmount !== null && (minValue === null || Number(movementAmount) >= minValue)
            && (maxValue === null || Number(movementAmount) <= maxValue)));
    });
  }, [allMovements, reportMovementFilter, movementTypeFilter, reportCodeFilter, reportOriginFilter, reportProductFilter, reportDateFrom, reportDateTo, movementValueFrom, movementValueTo]);
  const today = dateOnlyValue(new Date());
  const summaryPeriodStart = summaryPeriod === 'today'
    ? today
    : summaryPeriod === '7days'
      ? dateOnlyValue(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 6))
      : summaryPeriod === 'month'
        ? `${today.slice(0, 7)}-01`
        : summaryPeriod === 'year'
          ? `${today.slice(0, 4)}-01-01`
          : summaryPeriod === 'custom' ? customPeriodStart : '';
  const summaryPeriodEnd = summaryPeriod === 'custom' ? customPeriodEnd : summaryPeriod === 'all' ? '' : today;
  const visibleMaterials = useMemo(() => materials.filter((material) => {
    const query = materialFilter.trim().toLocaleLowerCase('pt-BR');
    const state = Number(material.stock) <= 0
      ? 'empty'
      : Number(material.stock) <= Number(material.minimumStock || 0)
        ? 'low'
        : 'available';
    const movements = materialMovements.filter((item) => item.materialId === material.id);
    const matchesMonth = !materialMonthFilter || movements.some((item) => {
      if (!item.createdAt) return false;
      const date = new Date(item.createdAt);
      return !Number.isNaN(date.getTime())
        && `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` === materialMonthFilter;
    });
    const matchesMovementType = !materialMovementTypeFilter
      || (materialMovementTypeFilter === 'import'
        ? movements.some((item) => item.type === 'import')
        : movements.some((item) => item.type !== 'import'));
    return (!query || `${material.name} ${material.sku || ''}`.toLocaleLowerCase('pt-BR').includes(query))
      && (!materialCategoryFilter || material.category === materialCategoryFilter)
      && (!materialStatusFilter || state === materialStatusFilter)
      && matchesMonth
      && matchesMovementType;
  }), [materials, materialMovements, materialFilter, materialCategoryFilter, materialStatusFilter, materialMonthFilter, materialMovementTypeFilter]);
  const visibleMaterialIds = new Set(visibleMaterials.map((item) => item.id));
  const stockSummaryMovements = materialMovements.filter((item) => {
    if (!visibleMaterialIds.has(item.materialId)) return false;
    const date = dateFilterValue(item.createdAt);
    return (summaryPeriod === 'all'
      || (Boolean(date) && (!summaryPeriodStart || date >= summaryPeriodStart) && (!summaryPeriodEnd || date <= summaryPeriodEnd)));
  });
  const entryQuantityTotal = stockSummaryMovements
    .filter((item) => item.type === 'in')
    .reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const exitQuantityTotal = stockSummaryMovements
    .filter((item) => item.type === 'out')
    .reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const entryValueTotal = stockSummaryMovements
    .filter((item) => item.type === 'in')
    .reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(materialById.get(item.materialId)?.unitCost) || 0), 0);
  const exitValueTotal = stockSummaryMovements
    .filter((item) => item.type === 'out')
    .reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(materialById.get(item.materialId)?.unitCost) || 0), 0);
  const currentStockQuantity = visibleMaterials.reduce((sum, item) => sum + (Number(item.stock) || 0), 0);
  const currentStockValue = visibleMaterials.reduce(
    (sum, item) => sum + (Number(item.stock) || 0) * (Number(item.unitCost) || 0),
    0,
  );
  const hasReportFilters = reportMovementFilter || reportCodeFilter || reportOriginFilter || reportProductFilter
    || reportDateFrom || reportDateTo || movementTypeFilter || movementValueFrom || movementValueTo;
  const visibleStockProducts = products.filter(
    (product) => String(product.name || '').trim().toLocaleLowerCase('pt-BR') !== 'painel acm',
  );
  const filteredStockCards = useMemo(() => {
    const codeTerm = reportCodeFilter.trim().toLocaleLowerCase('pt-BR');
    const productTerm = reportProductFilter.trim().toLocaleLowerCase('pt-BR');
    const originTerm = reportOriginFilter.trim().toLocaleLowerCase('pt-BR');
    const minValue = movementValueFrom === '' ? null : Number(movementValueFrom);
    const maxValue = movementValueTo === '' ? null : Number(movementValueTo);

    return visibleStockProducts.filter((product) => {
      const stockQty = Number(product.stock) || 0;
      const stockTotalCost = stockQty * productCost(product, products, expenses, activeDreReport, materials);
      const createdDate = dateFilterValue(product.createdAt);

      const movementMatches = !reportMovementFilter
        || (reportMovementFilter === 'in' && stockQty > 0)
        || (reportMovementFilter === 'out' && stockQty === 0);

      const typeMatches = !movementTypeFilter
        || movementTypeFilter === 'Cadastro'
        || movementTypeFilter === 'Manual';

      const codeMatches = !codeTerm
        || String(product.sku || '').toLocaleLowerCase('pt-BR').includes(codeTerm);

      const productMatches = !productTerm
        || `${product.name || ''} ${product.description || ''}`.toLocaleLowerCase('pt-BR').includes(productTerm);

      const originMatches = !originTerm
        || `${product.description || ''} ${product.name || ''}`.toLocaleLowerCase('pt-BR').includes(originTerm);

      const dateFromMatches = !reportDateFrom || (createdDate && createdDate >= reportDateFrom);
      const dateToMatches = !reportDateTo || (createdDate && createdDate <= reportDateTo);

      const valueMatches = (minValue === null && maxValue === null)
        || ((minValue === null || stockTotalCost >= minValue)
          && (maxValue === null || stockTotalCost <= maxValue));

      return movementMatches
        && typeMatches
        && codeMatches
        && productMatches
        && originMatches
        && dateFromMatches
        && dateToMatches
        && valueMatches;
    });
  }, [
    visibleStockProducts,
    products,
    expenses,
    activeDreReport,
    materials,
    reportMovementFilter,
    movementTypeFilter,
    reportCodeFilter,
    reportProductFilter,
    reportOriginFilter,
    reportDateFrom,
    reportDateTo,
    movementValueFrom,
    movementValueTo,
  ]);
  const stockAdjustmentProducts = products.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'));
  function openSelectedStockProduct() {
    const options = stockProductPickerType === 'report' ? stockReportProducts : stockAdjustmentProducts;
    const product = options.find((item) => item.id === stockProductPickerId);
    if (!product) return;
    setStockProductPickerOpen(false);
    if (stockProductPickerType === 'report') setStockReportProductDetail(product);
    else setStockProductDetail(product);
  }
  async function saveStockProduct(event) {
    event.preventDefault();
    if (!stockProductDetail) return;
    const data = new FormData(event.currentTarget);
    const details = {
      name: String(data.get('name') || '').trim(),
      sku: String(data.get('sku') || '').trim(),
      description: String(data.get('description') || '').trim(),
      purchaseCost: asNumber(data.get('purchaseCost')),
      laborCost: asNumber(data.get('laborCost')),
      packagingCost: asNumber(data.get('packagingCost')),
      otherCost: asNumber(data.get('otherCost')),
      monthlyVolume: Math.max(1, asNumber(data.get('monthlyVolume'))),
      rateioEnabled: data.get('rateioEnabled') === 'on',
      margin: Math.max(0, asNumber(data.get('margin'))),
    };
    await onRun(async () => {
      await updateDoc(doc(db, 'products', stockProductDetail.id), details);
      setStockProductDetail(null);
    }, undefined, {
      action: 'update',
      entity: 'product',
      entityId: stockProductDetail.id,
      sourceScreen: 'estoque',
      summary: `Atualizou o produto "${details.name}".`,
    });
  }
  async function saveStockReportProduct(event) {
    event.preventDefault();
    if (!stockReportProductDetail) return;
    const data = new FormData(event.currentTarget);
    const optionalNumber = (name) => {
      const value = String(data.get(name) || '').trim();
      return value === '' ? null : asNumber(value);
    };
    const details = {
      description: String(data.get('description') || '').trim(),
      initialBalance: asNumber(data.get('initialBalance')),
      finalBalance: asNumber(data.get('finalBalance')),
      lastInvoice: String(data.get('lastInvoice') || '').trim(),
      lastEntryDate: String(data.get('lastEntryDate') || ''),
      lastUnitCost: optionalNumber('lastUnitCost'),
      totalEntryQuantity: asNumber(data.get('totalEntryQuantity')),
      totalEntryValue: asNumber(data.get('totalEntryValue')),
      totalExitQuantity: asNumber(data.get('totalExitQuantity')),
      totalExitValue: asNumber(data.get('totalExitValue')),
    };
    await onRun(async () => {
      await updateDoc(doc(db, 'stockReportProducts', stockReportProductDetail.id), details);
      setStockReportProductDetail(null);
    }, undefined, {
      action: 'update',
      entity: 'stock_report_product',
      entityId: stockReportProductDetail.id,
      sourceScreen: 'estoque',
      summary: `Atualizou o produto importado "${details.description || stockReportProductDetail.code}".`,
    });
  }
  async function removeStockReportProductRecord(product) {
    await onRun(async () => {
      await deleteStockReportProduct(product.code);
      setDeleteProductCandidate(null);
      setStockReportProductDetail(null);
    }, undefined, {
      action: 'delete',
      entity: 'stock_report_product',
      entityId: product.id,
      sourceScreen: 'estoque',
      summary: `Excluiu o produto importado "${product.description || product.code}".`,
    });
  }
  async function createManualProduct(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const initialStock = Math.max(0, asNumber(data.get('stock')));
    const details = {
      name: String(data.get('name') || '').trim(),
      sku: String(data.get('sku') || '').trim(),
      description: String(data.get('description') || '').trim(),
      purchaseCost: asNumber(data.get('purchaseCost')),
      laborCost: asNumber(data.get('laborCost')),
      packagingCost: asNumber(data.get('packagingCost')),
      otherCost: asNumber(data.get('otherCost')),
      monthlyVolume: Math.max(1, asNumber(data.get('monthlyVolume'))),
      rateioEnabled: data.get('rateioEnabled') === 'on',
      margin: Math.max(0, asNumber(data.get('margin'))),
      stock: initialStock,
      createdAt: serverTimestamp(),
    };
    const productRef = doc(collection(db, 'products'));
    const batch = writeBatch(db);
    batch.set(productRef, details);
    if (initialStock > 0) {
      batch.set(doc(collection(db, 'stockMovements')), {
        productId: productRef.id,
        productName: details.name,
        type: 'in',
        quantity: initialStock,
        reason: 'Estoque inicial',
        createdAt: serverTimestamp(),
        createdBy: user.uid,
      });
    }
    const saved = await onRun(() => batch.commit(), undefined, {
      action: 'create',
      entity: 'product',
      entityId: productRef.id,
      sourceScreen: 'estoque',
      summary: `Cadastrou o produto "${details.name}" manualmente.`,
    });
    if (saved) setManualProductModal(false);
  }
  async function removeStockProductRecord(product) {
    if (Number(product.stock) > 0) {
      setDeleteProductCandidate(null);
      await onRun(async () => { throw new Error('Zere o estoque antes de excluir este produto.'); });
      return;
    }
    await onRun(async () => {
      await deleteDoc(doc(db, 'products', product.id));
      setDeleteProductCandidate(null);
      setStockProductDetail(null);
    }, undefined, {
      action: 'delete',
      entity: 'product',
      entityId: product.id,
      sourceScreen: 'estoque',
      summary: `Excluiu o produto "${product.name}".`,
    });
  }
  async function removeStockProduct(product) {
    if (!window.confirm(`Excluir ${product.name}? Produtos com saldo positivo precisam ser zerados antes da exclusão.`)) return;
    await removeStockProductRecord(product);
  }
  async function confirmStockProductRemoval() {
    if (!deleteProductCandidate) return;
    if (deleteProductCandidate.type === 'report') {
      await removeStockReportProductRecord(deleteProductCandidate.product);
      return;
    }
    await removeStockProductRecord(deleteProductCandidate.product);
  }
  async function adjustStock(event) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    const product = eligibleProducts.find((item) => item.id === data.get('productId'));
    const quantity = asNumber(data.get('quantity')); const type = String(data.get('type'));
    const delta = type === 'in' ? quantity : -quantity;
    if (!product || !quantity) return;
    if (Number(product.stock) + delta < 0) { await onRun(async () => { throw new Error('A saída é maior que o saldo disponível.'); }); return; }
    await onRun(async () => {
      await adjustProductStock({
        productId: product.id,
        delta,
        type,
        reason: String(data.get('reason')).trim(),
        userId: user.uid,
        actorName: profile?.name || user.email,
      });
      setModal(false);
    });
  }
  async function selectImportFile(event, source = 'file') {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setImportFile(file);
    setImportSource(source);
    setImportRows([]);
    setIgnoredErpRows(0);
    setImportError('');
    setImportStatus('');
    setImportProgress('Lendo arquivo…');
    setCompletedProductIds([]);
    setImportModal(true);
    setImportBusy(true);
    try {
      if (source === 'erp') {
        const parsed = await parseErpStockFile(file);
        setImportRows(parsed.rows);
        setIgnoredErpRows(parsed.ignoredNonpositiveTotals);
      } else {
        setImportRows(await parseStockFile(file));
      }
    } catch (issue) {
      setImportError(issue.message || 'Não foi possível ler o arquivo selecionado.');
    } finally {
      setImportBusy(false);
      setImportProgress('');
    }
  }
  async function selectStockReport(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setReportFile(file);
    setReportData(null);
    setReportProductCounts({ new: 0, updated: 0 });
    setReportMaterialCounts({ new: 0, updated: 0 });
    setReportError('');
    setReportStatus('');
    setReportProgress('Lendo relatório…');
    setReportModal(true);
    setReportBusy(true);
    try {
      const parsed = await parseStockMovementReport(file);
      const existingProducts = await listStockReportProducts();
      const existingCodes = new Set(existingProducts.map((item) => item.code));
      const updated = parsed.products.filter((item) => existingCodes.has(item.code)).length;
      setReportProductCounts({ new: parsed.products.length - updated, updated });
      const existingMaterialCodes = new Set(materials.map((item) => String(item.sku || '').trim()));
      const updatedMaterials = parsed.products.filter((item) => existingMaterialCodes.has(item.code)).length;
      setReportMaterialCounts({ new: parsed.products.length - updatedMaterials, updated: updatedMaterials });
      setReportData(parsed);
    } catch (issue) {
      setReportError(issue.message || 'Não foi possível ler o relatório selecionado.');
    } finally {
      setReportBusy(false);
      setReportProgress('');
    }
  }
  function closeStockReportModal() {
    if (reportBusy) return;
    setReportModal(false);
    setReportFile(null);
    setReportData(null);
    setReportProductCounts({ new: 0, updated: 0 });
    setReportMaterialCounts({ new: 0, updated: 0 });
    setReportError('');
    setReportStatus('');
    setReportProgress('');
  }
  async function importStockReport() {
    if (!reportData || reportBusy) return;
    setReportBusy(true);
    setReportError('');
    setReportStatus('');
    const productBatches = [];
    const movementBatches = [];
    for (let offset = 0; offset < reportData.products.length; offset += STOCK_REPORT_PRODUCT_CHUNK_SIZE) {
      productBatches.push(reportData.products.slice(offset, offset + STOCK_REPORT_PRODUCT_CHUNK_SIZE));
    }
    for (let offset = 0; offset < reportData.movements.length; offset += STOCK_REPORT_MOVEMENT_CHUNK_SIZE) {
      movementBatches.push(reportData.movements.slice(offset, offset + STOCK_REPORT_MOVEMENT_CHUNK_SIZE));
    }
    const batchCount = Math.max(productBatches.length, movementBatches.length);
    let completedBatches = 0;
    try {
      for (let index = 0; index < batchCount; index += 1) {
        const productsBatch = productBatches[index] || [];
        const movementsBatch = movementBatches[index] || [];
        setReportProgress(`Gravando lote ${index + 1} de ${batchCount} (${productsBatch.length} produtos, ${movementsBatch.length} movimentações)…`);
        let batchError = '';
        const succeeded = await onRun(
          () => importStockReportBatch(productsBatch, movementsBatch, user.uid, profile?.name || user.email),
          (message) => { batchError = message; },
        );
        if (!succeeded) {
          setReportError(`Falha no lote ${index + 1}. ${completedBatches} de ${batchCount} lotes foram concluídos. Reimporte o mesmo relatório para retomar com segurança: os dados são atualizados por código e as movimentações são deduplicadas. ${batchError}`);
          return;
        }
        completedBatches += 1;
      }
      const productLabel = reportData.products.length === 1 ? 'produto' : 'produtos';
      const movementLabel = reportData.movements.length === 1 ? 'movimentação única' : 'movimentações únicas';
      setReportStatus(`Importação concluída: ${reportData.products.length} ${productLabel} (${reportProductCounts.new} novos, ${reportProductCounts.updated} atualizados); catálogo de materiais (novos: ${reportMaterialCounts.new}, atualizados: ${reportMaterialCounts.updated}); ${reportData.movements.length} ${movementLabel}.`);
    } finally {
      setReportProgress('');
      setReportBusy(false);
    }
  }
  function downloadImportTemplate() {
    const csv = '\uFEFFsku;produto;quantidade\r\nCOD-001;Produto cadastrado;10\r\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'modelo-importacao-estoque.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function closeImportModal(force = false) {
    if (!force && completedLineCount > 0 && remainingGroups.length > 0
      && !window.confirm(`A importação já confirmou ${completedLineCount} linha(s). Fechar agora e reimportar o arquivo completo poderá duplicar essas entradas. Deseja fechar?`)) return;
    setImportModal(false);
    setImportFile(null);
    setImportRows([]);
    setImportSource('file');
    setIgnoredErpRows(0);
    setImportError('');
    setImportStatus('');
    setImportProgress('');
    setCompletedProductIds([]);
    setImportBusy(false);
  }
  async function importStock() {
    if (!importFile || !importRows.length || importPlan.errors.length || importBusy || !remainingGroups.length) return;
    setImportBusy(true);
    setImportStatus('');
    let importedLines = completedLineCount;
    let allSaved = true;
    const batchCount = Math.ceil(remainingGroups.length / STOCK_IMPORT_CHUNK_SIZE);
    for (let offset = 0; offset < remainingGroups.length; offset += STOCK_IMPORT_CHUNK_SIZE) {
      const groups = remainingGroups.slice(offset, offset + STOCK_IMPORT_CHUNK_SIZE);
      const batchNumber = Math.floor(offset / STOCK_IMPORT_CHUNK_SIZE) + 1;
      setImportProgress(`Gravando lote ${batchNumber} de ${batchCount}…`);
      let batchError = '';
      const succeeded = await onRun(
        () => importStockBatch(groups, importFile.name, user.uid, profile?.name || user.email),
        (message) => { batchError = message; },
      );
      if (!succeeded) {
        allSaved = false;
        setImportStatus(`Falha no lote ${batchNumber}. ${importedLines} de ${importRows.length} linhas já foram confirmadas; os lotes restantes continuam pendentes. Tente novamente para retomar sem repetir os lotes concluídos. ${batchError}`);
        break;
      }
      importedLines += groups.reduce((sum, group) => sum + group.lineCount, 0);
      setCompletedProductIds((current) => [...current, ...groups.map((group) => group.product.id)]);
    }
    setImportProgress('');
    setImportBusy(false);
    if (allSaved) closeImportModal(true);
  }
  return <><input ref={reportFileInput} type="file" accept=".xls,.xlsx" hidden onChange={selectStockReport} />
    <section className="panel stock-summary-panel">
      <div className="stock-summary-heading"><div><h2>Resumo do estoque</h2><p className="muted">Indicadores calculados conforme os materiais e filtros exibidos na tabela abaixo.</p></div>
        <Field label="Período dos indicadores" className="stock-period-field"><select value={summaryPeriod} onChange={(event) => setSummaryPeriod(event.currentTarget.value)}><option value="today">Hoje</option><option value="7days">Últimos 7 dias</option><option value="month">Este mês</option><option value="year">Este ano</option><option value="all">Todo o período</option><option value="custom">Período específico</option></select></Field>
      </div>
      {summaryPeriod === 'custom' && <div className="stock-custom-period"><Field label="De"><input type="date" value={customPeriodStart} max={customPeriodEnd || undefined} onChange={(event) => setCustomPeriodStart(event.currentTarget.value)} /></Field><Field label="Até"><input type="date" value={customPeriodEnd} min={customPeriodStart || undefined} onChange={(event) => setCustomPeriodEnd(event.currentTarget.value)} /></Field></div>}
      <div className="metric-grid stock-summary-grid">
        <article className="metric-card"><div className="metric-icon green"><ArrowDownToLine size={19} /></div><p>Total de entradas</p><strong>{money(entryValueTotal)}</strong><small>{stockQuantityLabel(entryQuantityTotal)} un. · {stockSummaryMovements.filter((item) => item.type === 'in').length} movimentos</small></article>
        <article className="metric-card"><div className="metric-icon red"><ArrowUpFromLine size={19} /></div><p>Total de saídas</p><strong>{money(exitValueTotal)}</strong><small>{stockQuantityLabel(exitQuantityTotal)} un. · {stockSummaryMovements.filter((item) => item.type === 'out').length} movimentos</small></article>
        <article className="metric-card"><div className="metric-icon blue"><Boxes size={19} /></div><p>Quantidade em estoque</p><strong>{stockQuantityLabel(currentStockQuantity)}</strong><small>{visibleMaterials.length} materiais na tabela</small></article>
        <article className="metric-card"><div className="metric-icon violet"><CircleDollarSign size={19} /></div><p>Valor total em estoque</p><strong>{money(currentStockValue)}</strong><small>Saldo atual × custo unitário</small></article>
      </div>
    </section>
    <MaterialsCatalog
      materials={materials}
      materialMovements={materialMovements}
      products={products}
      onRun={onRun}
      user={user}
      profile={profile}
      onDownloadTemplate={downloadImportTemplate}
      onImportMovement={() => reportFileInput.current?.click()}
      materialFilter={materialFilter}
      setMaterialFilter={setMaterialFilter}
      categoryFilter={materialCategoryFilter}
      setCategoryFilter={setMaterialCategoryFilter}
      statusFilter={materialStatusFilter}
      setStatusFilter={setMaterialStatusFilter}
      monthFilter={materialMonthFilter}
      setMonthFilter={setMaterialMonthFilter}
      movementTypeFilter={materialMovementTypeFilter}
      setMovementTypeFilter={setMaterialMovementTypeFilter}
    />
    {importModal && <Modal title={importSource === 'erp' ? 'Importar relatório do ERP' : 'Importar arquivo para o estoque'} onClose={closeImportModal} closeDisabled={importBusy} className="stock-import-modal"><div className="modal-form">
      {importFile && <p className="muted">Arquivo: <strong>{importFile.name}</strong></p>}
      <div className="quote-info"><Upload size={17} /><span>{importSource === 'erp' ? 'Relatório ERP: o código vem da coluna A, o produto da B e a quantidade da coluna Quant. Est. (U:W). O total das colunas X:Z é somado; linhas com total menor ou igual a zero são ignoradas.' : 'As quantidades serão somadas ao saldo atual. Os produtos precisam estar cadastrados e serão localizados pelo SKU ou, sem SKU, pelo nome exato. Planilhas usam a primeira aba; arquivos limitados a 10 MB e processados em lotes.'}</span></div>
      {importProgress && <p className="muted">{importProgress}</p>}
      {importError && <p className="error-text" role="alert">{importError}</p>}
      {!importBusy && !importError && importSource === 'erp' && !importRows.length && ignoredErpRows > 0 && <p className="muted" role="status">Nenhum produto importável: {ignoredErpRows} linha(s) ignorada(s) por total X:Z menor ou igual a zero.</p>}
      {!importBusy && !importError && importRows.length > 0 && <>
        <p className="muted">{importRows.length} {importRows.length === 1 ? 'linha encontrada' : 'linhas encontradas'} · {importPlan.groups.length} produtos identificados · {completedLineCount} linhas já confirmadas{importSource === 'erp' && ignoredErpRows ? ` · ${ignoredErpRows} linhas ignoradas (total X:Z ≤ 0)` : ''}</p>
        <div className="table-wrap stock-import-preview"><table><thead><tr><th>Produto</th><th>SKU</th><th>Quantidade de entrada</th><th>Linhas</th><th>Status</th></tr></thead><tbody>
          {previewGroups.map((group) => <tr key={group.product.id}><td><strong>{group.product.name}</strong></td><td>{group.product.sku || '—'}</td><td>{group.quantity} un.</td><td>{group.lineCount}</td><td>{completedProducts.has(group.product.id) ? 'Concluído' : 'Pendente'}</td></tr>)}
          {importPlan.groups.length > previewGroups.length && <tr><td colSpan="5">Mais {importPlan.groups.length - previewGroups.length} produtos na lista; todos serão importados.</td></tr>}
        </tbody></table></div>
        {importStatus && <div className="stock-import-errors" role="alert"><strong>Importação parcial interrompida</strong><p>{importStatus}</p></div>}
        {importPlan.errors.length > 0 && <div className="stock-import-errors" role="alert"><strong>Corrija as linhas abaixo antes de importar:</strong><ul>{importPlan.errors.slice(0, 8).map((item) => <li key={item.rowNumber}>Linha {item.rowNumber}: {item.message}</li>)}{importPlan.errors.length > 8 && <li>e mais {importPlan.errors.length - 8} linhas com problemas.</li>}</ul></div>}
      </>}
      <div className="modal-actions"><button type="button" className="secondary-button" disabled={importBusy} onClick={closeImportModal}>Cancelar</button><button className="primary-button" disabled={importBusy || !!importError || !importRows.length || importPlan.errors.length > 0 || !remainingGroups.length} onClick={importStock}><Upload size={16} /> {completedLineCount ? 'Retomar' : 'Importar'} {remainingGroups.length} {remainingGroups.length === 1 ? 'produto' : 'produtos'} {completedLineCount ? 'pendentes' : ''}</button></div>
    </div></Modal>}
    {reportModal && <Modal title="Importar movimentação Êxitho (XLS)" onClose={closeStockReportModal} closeDisabled={reportBusy} className="stock-import-modal"><div className="modal-form">
      {reportFile && <p className="muted">Arquivo: <strong>{reportFile.name}</strong></p>}
      <div className="quote-info"><Upload size={17} /><span>O relatório será salvo no histórico e criará/atualizará materiais pelo código do ERP, usando o saldo final e o último custo unitário disponível. Novos materiais usam categoria Matéria-prima e unidade un; materiais já cadastrados mantêm categoria, unidade, estoque mínimo e fornecedor. O estoque dos produtos acabados não será alterado.</span></div>
      {reportProgress && <p className="muted" role="status">{reportProgress}</p>}
      {reportError && <div className="stock-import-errors" role="alert"><strong>Não foi possível concluir a importação.</strong><p>{reportError}</p></div>}
      {reportStatus && <p className="success-text" role="status">{reportStatus}</p>}
      {reportData && <>
        <p className="muted">Produtos identificados: {reportData.products.length} (novos: {reportProductCounts.new}; atualizações: {reportProductCounts.updated}) · Materiais: criar {reportMaterialCounts.new}, atualizar {reportMaterialCounts.updated} · Movimentações lidas: {reportData.movementRowsRead} ({reportData.movements.length} únicas){reportData.duplicateMovementCount ? ` · ${reportData.duplicateMovementCount} duplicadas no arquivo` : ''}</p>
        <div className="table-wrap stock-import-preview"><table><thead><tr><th>Código</th><th>Descrição</th><th>Saldo final</th><th>Última entrada</th><th>Último custo unitário</th></tr></thead><tbody>
          {reportData.products.slice(0, 10).map((product) => <tr key={product.code}><td>{product.code}</td><td><strong>{product.description || '—'}</strong></td><td>{new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 }).format(product.finalBalance)}</td><td>{dateOnlyLabel(product.lastEntryDate)}</td><td>{product.lastUnitCost == null ? '—' : money(product.lastUnitCost)}</td></tr>)}
          {reportData.products.length > 10 && <tr><td colSpan="5">Mais {reportData.products.length - 10} produtos identificados; todos serão importados.</td></tr>}
        </tbody></table></div>
        {reportData.warnings.length > 0 && <div className="stock-import-errors" role="status"><strong>{reportData.warnings.length} aviso(s) de leitura:</strong><ul>{reportData.warnings.slice(0, 8).map((warning, index) => <li key={`${warning.rowNumber}-${index}`}>Linha {warning.rowNumber}: {warning.message}</li>)}{reportData.warnings.length > 8 && <li>e mais {reportData.warnings.length - 8} aviso(s).</li>}</ul></div>}
      </>}
      <div className="modal-actions"><button type="button" className="secondary-button" disabled={reportBusy} onClick={closeStockReportModal}>Fechar</button><button className="primary-button" disabled={reportBusy || !reportData || !!reportError || !!reportStatus} onClick={importStockReport}><Upload size={16} /> {reportBusy ? 'Importando…' : reportStatus ? 'Importação concluída' : 'Importar relatório'}</button></div>
    </div></Modal>}
    {stockProductPickerOpen && <Modal title="Selecionar produto para edição" onClose={() => setStockProductPickerOpen(false)} className="stock-product-picker-modal">
      <div className="modal-form">
        <p className="muted">{stockProductPickerType === 'report' ? 'Selecione o produto importado do relatório que deseja alterar.' : 'Esta linha não está vinculada diretamente a um cadastro. Selecione o produto cadastrado que deseja alterar.'}</p>
        <Field label="Produto"><select value={stockProductPickerId} onChange={(event) => setStockProductPickerId(event.currentTarget.value)}><option value="">Selecione um produto</option>{(stockProductPickerType === 'report' ? stockReportProducts : stockAdjustmentProducts).map((item) => <option value={item.id} key={item.id}>{stockProductPickerType === 'report' ? `${item.code} · ${item.description}` : `${item.name}${item.sku ? ` · ${item.sku}` : ''}`}</option>)}</select></Field>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setStockProductPickerOpen(false)}>Cancelar</button><button type="button" className="primary-button" disabled={!stockProductPickerId} onClick={openSelectedStockProduct}>Abrir detalhamento</button></div>
      </div>
    </Modal>}
    {stockProductDetail && <Modal title={`Detalhamento do produto: ${stockProductDetail.name}`} onClose={() => setStockProductDetail(null)} className="stock-detail-modal">
      <form className="modal-form stock-detail-form" onSubmit={saveStockProduct}>
        <Field label="Nome do produto"><input name="name" required defaultValue={stockProductDetail.name || ''} /></Field>
        <div className="field-grid"><Field label="Código / SKU"><input name="sku" defaultValue={stockProductDetail.sku || ''} /></Field><Field label="Descrição"><input name="description" defaultValue={stockProductDetail.description || ''} /></Field></div>
        <div className="form-section-label">Composição do custo unitário</div>
        <div className="field-grid two">
          <Field label="Matéria-prima / compra (R$)"><input name="purchaseCost" type="number" min="0" step="0.01" defaultValue={stockProductDetail.purchaseCost ?? 0} /></Field>
          <Field label="Mão de obra (R$)"><input name="laborCost" type="number" min="0" step="0.01" defaultValue={stockProductDetail.laborCost ?? 0} /></Field>
          <Field label="Embalagem (R$)"><input name="packagingCost" type="number" min="0" step="0.01" defaultValue={stockProductDetail.packagingCost ?? 0} /></Field>
          <Field label="Outros custos diretos (R$)"><input name="otherCost" type="number" min="0" step="0.01" defaultValue={stockProductDetail.otherCost ?? 0} /></Field>
        </div>
        <div className="field-grid"><Field label="Volume mensal estimado (un.)"><input name="monthlyVolume" type="number" min="1" step="1" required defaultValue={stockProductDetail.monthlyVolume ?? 100} /></Field><Field label="Margem desejada (%)"><input name="margin" type="number" min="0" step="0.1" defaultValue={stockProductDetail.margin ?? 30} /></Field></div>
        <label className="check-label"><input name="rateioEnabled" type="checkbox" defaultChecked={Boolean(stockProductDetail.rateioEnabled)} /> Incluir despesas rateadas no custo</label>
        <div className="field-grid stock-product-readonly">
          <Field label="Estoque atual (un.)"><input value={stockQuantityLabel(stockProductDetail.stock)} readOnly /></Field>
          <Field label="Custo unitário atual"><input value={money(productCost(stockProductDetail, products, expenses, activeDreReport, materials))} readOnly /></Field>
          <Field label="Preço sugerido atual"><input value={money(productCost(stockProductDetail, products, expenses, activeDreReport, materials) * (1 + Number(stockProductDetail.margin || 0) / 100))} readOnly /></Field>
          <Field label="Cadastrado em"><input value={dateOnlyLabel(dateFilterValue(stockProductDetail.createdAt))} readOnly /></Field>
        </div>
        <p className="muted stock-detail-note">O saldo é atualizado por movimentações de estoque; altere-o pelo botão Movimentar estoque.</p>
        <div className="modal-actions stock-detail-actions">
          <button type="button" className="secondary-button stock-delete-button" onClick={() => setDeleteProductCandidate({ type: 'catalog', product: stockProductDetail })}><Trash2 size={15} /> Remover cadastro</button>
          <button type="button" className="secondary-button" onClick={() => setStockProductDetail(null)}>Cancelar</button>
          <button type="submit" className="primary-button">Salvar alterações</button>
        </div>
      </form>
    </Modal>}
    {stockReportProductDetail && <Modal title={`Detalhamento do produto: ${stockReportProductDetail.description || stockReportProductDetail.code}`} onClose={() => setStockReportProductDetail(null)} className="stock-detail-modal">
      <form className="modal-form stock-detail-form" onSubmit={saveStockReportProduct}>
        <div className="field-grid"><Field label="Código do produto"><input value={stockReportProductDetail.code || ''} readOnly /></Field><Field label="Descrição"><input name="description" required defaultValue={stockReportProductDetail.description || ''} /></Field></div>
        <div className="form-section-label">Informações do relatório importado</div>
        <div className="field-grid two">
          <Field label="Saldo inicial (un.)"><input name="initialBalance" type="number" min="0" step="0.0001" defaultValue={stockReportProductDetail.initialBalance ?? 0} /></Field>
          <Field label="Saldo final (un.)"><input name="finalBalance" type="number" min="0" step="0.0001" defaultValue={stockReportProductDetail.finalBalance ?? 0} /></Field>
          <Field label="Número da última NF"><input name="lastInvoice" defaultValue={stockReportProductDetail.lastInvoice || ''} /></Field>
          <Field label="Data da última entrada"><input name="lastEntryDate" type="date" defaultValue={stockReportProductDetail.lastEntryDate || ''} /></Field>
          <Field label="Último custo unitário (R$)"><input name="lastUnitCost" type="number" min="0" step="0.0001" defaultValue={stockReportProductDetail.lastUnitCost ?? ''} /></Field>
        </div>
        <div className="form-section-label">Totais de movimentação</div>
        <div className="field-grid two">
          <Field label="Quantidade total de entrada"><input name="totalEntryQuantity" type="number" min="0" step="0.0001" defaultValue={stockReportProductDetail.totalEntryQuantity ?? 0} /></Field>
          <Field label="Valor total de entrada (R$)"><input name="totalEntryValue" type="number" min="0" step="0.01" defaultValue={stockReportProductDetail.totalEntryValue ?? 0} /></Field>
          <Field label="Quantidade total de saída"><input name="totalExitQuantity" type="number" min="0" step="0.0001" defaultValue={stockReportProductDetail.totalExitQuantity ?? 0} /></Field>
          <Field label="Valor total de saída (R$)"><input name="totalExitValue" type="number" min="0" step="0.01" defaultValue={stockReportProductDetail.totalExitValue ?? 0} /></Field>
          <Field label="Movimentações importadas"><input value={stockReportProductDetail.movementCount ?? 0} readOnly /></Field>
        </div>
        <p className="muted stock-detail-note">O código é mantido para preservar a identificação e a deduplicação nas próximas importações.</p>
        <div className="modal-actions stock-detail-actions">
          <button type="button" className="secondary-button stock-delete-button" onClick={() => setDeleteProductCandidate({ type: 'report', product: stockReportProductDetail })}><Trash2 size={15} /> Remover cadastro</button>
          <button type="button" className="secondary-button" onClick={() => setStockReportProductDetail(null)}>Cancelar</button>
          <button type="submit" className="primary-button">Salvar alterações</button>
        </div>
      </form>
    </Modal>}
    {deleteProductCandidate && <Modal title="Confirmar remoção" onClose={() => setDeleteProductCandidate(null)} className="stock-delete-confirm-modal">
      <p className="stock-delete-confirm-text">Remover o cadastro produto ({deleteProductCandidate.product.description || deleteProductCandidate.product.name || deleteProductCandidate.product.code})</p>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setDeleteProductCandidate(null)}>Não</button><button type="button" className="primary-button stock-confirm-delete" onClick={confirmStockProductRemoval}>Sim</button></div>
    </Modal>}
    {manualProductModal && <Modal title="Adicionar produto manualmente" onClose={() => setManualProductModal(false)} className="stock-detail-modal">
      <form className="modal-form stock-detail-form" onSubmit={createManualProduct}>
        <Field label="Nome do produto"><input name="name" required autoFocus /></Field>
        <div className="field-grid"><Field label="Código / SKU"><input name="sku" /></Field><Field label="Descrição"><input name="description" /></Field></div>
        <div className="form-section-label">Estoque e composição do custo</div>
        <div className="field-grid two">
          <Field label="Saldo inicial (un.)"><input name="stock" type="number" min="0" step="1" defaultValue="0" /></Field>
          <Field label="Matéria-prima / compra (R$)"><input name="purchaseCost" type="number" min="0" step="0.01" defaultValue="0" /></Field>
          <Field label="Mão de obra (R$)"><input name="laborCost" type="number" min="0" step="0.01" defaultValue="0" /></Field>
          <Field label="Embalagem (R$)"><input name="packagingCost" type="number" min="0" step="0.01" defaultValue="0" /></Field>
          <Field label="Outros custos diretos (R$)"><input name="otherCost" type="number" min="0" step="0.01" defaultValue="0" /></Field>
          <Field label="Volume mensal estimado (un.)"><input name="monthlyVolume" type="number" min="1" step="1" defaultValue="100" required /></Field>
          <Field label="Margem desejada (%)"><input name="margin" type="number" min="0" step="0.1" defaultValue="30" /></Field>
        </div>
        <label className="check-label"><input name="rateioEnabled" type="checkbox" defaultChecked /> Incluir despesas rateadas no custo</label>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setManualProductModal(false)}>Cancelar</button><button type="submit" className="primary-button">Salvar produto</button></div>
      </form>
    </Modal>}
    {modal && <Modal title="Movimentar estoque" onClose={() => setModal(false)}><form className="modal-form" onSubmit={adjustStock}><Field label="Produto"><select name="productId" required defaultValue=""><option value="" disabled>Selecione um produto</option>{stockAdjustmentProducts.map((item) => <option value={item.id} key={item.id}>{item.name}{item.sku ? ` · ${item.sku}` : ''} · saldo ${item.stock}</option>)}</select></Field><div className="field-grid"><Field label="Tipo de movimento"><select name="type"><option value="in">Entrada</option><option value="out">Saída</option></select></Field><Field label="Quantidade"><input name="quantity" type="number" min="1" step="1" required /></Field></div><Field label="Motivo"><input name="reason" placeholder="Ex.: compra, ajuste, perda" required /></Field><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModal(false)}>Cancelar</button><button className="primary-button">Registrar movimento</button></div></form></Modal>}
  </>;
}

function QuotesPage({ products, materials = [], expenses, quotes, profiles, onRun, user, profile, activeDreReport }) {
  const [modal, setModal] = useState(false);
  const [revisionQuote, setRevisionQuote] = useState(null);
  const [previewQuote, setPreviewQuote] = useState(null);
  const [customerFilter, setCustomerFilter] = useState('');
  const [quoteDateFrom, setQuoteDateFrom] = useState('');
  const [quoteDateTo, setQuoteDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [summaryPeriod, setSummaryPeriod] = useState('month');
  const [customPeriodStart, setCustomPeriodStart] = useState(`${dateOnlyValue(new Date()).slice(0, 7)}-01`);
  const [customPeriodEnd, setCustomPeriodEnd] = useState(dateOnlyValue(new Date()));
  const [quoteDraft, setQuoteDraft] = useState({
    customer: '', customerEmail: '', productId: '', quantity: '1', margin: '30',
    unitPrice: '', discountPercent: '0', validityDays: '30', paymentMethod: 'Pix', installments: '1',
  });
  const [outOfTermQuote, setOutOfTermQuote] = useState(null);
  const [outOfTermReason, setOutOfTermReason] = useState('');
  const [exceptionalQuote, setExceptionalQuote] = useState(null);
  const [exceptionalReason, setExceptionalReason] = useState('');
  const [belowCostQuote, setBelowCostQuote] = useState(null);
  const [shareQuote, setShareQuote] = useState(null);
  const [shareContacts, setShareContacts] = useState([]);
  const [shareRecipientId, setShareRecipientId] = useState('');
  const [shareText, setShareText] = useState('');
  const [shareError, setShareError] = useState('');
  const [contactsLoading, setContactsLoading] = useState(false);
  const [sharing, setSharing] = useState(false);

  const eligibleProducts = useMemo(
    () => (products || []).filter(
      (item) => item.status !== 'inactive'
        && item.status !== 'draft'
        && String(item.name || '').trim().toLocaleLowerCase('pt-BR') !== 'painel acm',
    ),
    [products],
  );

  function hasExceededStock(quote) {
    if (!quote) return false;
    const product = (products || []).find((item) => item.id === quote.productId)
      || (products || []).find((item) => String(item.name || '').trim().toLocaleLowerCase('pt-BR') === String(quote.productName || '').trim().toLocaleLowerCase('pt-BR'));
    const availableStock = Number(product?.stock) || 0;
    const requestedQuantity = Number(quote.quantity) || 0;
    return requestedQuantity > availableStock;
  }

  function openQuoteForm(quote = null) {
    setRevisionQuote(quote);
    if (quote) {
      const installments = Number(quote.installmentCount)
        || Number(String(quote.paymentTerms || '').match(/\d+/)?.[0])
        || 1;
      setQuoteDraft({
        customer: quote.customer || '',
        customerEmail: quote.customerEmail || '',
        productId: quote.productId || '',
        quantity: String(quote.quantity || 1),
        margin: String(quote.margin ?? 30),
        unitPrice: String(quote.listUnitPrice ?? quote.unitPrice ?? ''),
        discountPercent: String(quote.discountPercent || 0),
        validityDays: String(quote.validityDays || 30),
        paymentMethod: ['Pix', 'Cartão', 'Boleto'].includes(quote.paymentMethod) ? quote.paymentMethod : 'Pix',
        installments: String(Math.min(12, Math.max(1, installments))),
      });
    } else {
      setQuoteDraft({
        customer: '', customerEmail: '', productId: '', quantity: '1', margin: '30',
        unitPrice: '', discountPercent: '0', validityDays: '30', paymentMethod: 'Pix', installments: '1',
      });
    }
    setModal(true);
  }

  function updateQuoteDraft(field, value) {
    setQuoteDraft((current) => {
      if (field === 'productId' || field === 'margin') {
        const productId = field === 'productId' ? value : current.productId;
        const margin = field === 'margin' ? asNumber(value) : asNumber(current.margin);
        const product = eligibleProducts.find((item) => item.id === productId);
        const unitCost = product ? productCost(product, products, expenses, activeDreReport, materials) : 0;
        return {
          ...current,
          [field]: value,
          unitPrice: product ? String(roundMoney(unitCost * (1 + margin / 100))) : '',
        };
      }
      return { ...current, [field]: value };
    });
  }

  async function saveQuote(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const product = eligibleProducts.find((item) => item.id === data.get('productId'));
    if (!product) return;

    const quantity = asNumber(data.get('quantity'));
    const margin = asNumber(data.get('margin'));
    const discountPercent = asNumber(data.get('discountPercent'));
    const validityDays = asNumber(data.get('validityDays'));
    const unitCost = productCost(product, products, expenses, activeDreReport, materials);
    const suggestedPrice = unitCost * (1 + margin / 100);
    const customPrice = String(data.get('unitPrice') || '').trim();
    const listUnitPrice = roundMoney(customPrice === '' ? suggestedPrice : asNumber(customPrice));
    const unitPrice = roundMoney(listUnitPrice * (1 - discountPercent / 100));
    const subtotal = roundMoney(quantity * listUnitPrice);
    const total = roundMoney(quantity * unitPrice);
    const createdAt = new Date();
    const validUntilDate = new Date(createdAt);
    validUntilDate.setDate(validUntilDate.getDate() + validityDays);
    const paymentMethod = String(data.get('paymentMethod') || '');
    const installmentCount = paymentMethod === 'Pix' ? 1 : asNumber(data.get('installments'));
    const quote = {
      customer: String(data.get('customer')).trim(),
      customerEmail: String(data.get('customerEmail') || '').trim(),
      productId: product.id,
      productName: product.name,
      quantity,
      unitCost,
      listUnitPrice,
      unitPrice,
      margin,
      discountPercent,
      discountAmount: roundMoney(subtotal - total),
      subtotal,
      total,
      suggestedUnitPrice: roundMoney(suggestedPrice),
      paymentMethod,
      installmentCount,
      paymentTerms: paymentMethod === 'Pix'
        ? 'À vista'
        : `${installmentCount} ${installmentCount === 1 ? 'parcela' : 'parcelas'}`,
      validityDays,
      validUntil: dateOnlyValue(validUntilDate),
      status: 'pending',
      createdBy: user.uid,
      createdByName: profile?.name || user.email,
      createdAt: createdAt.toISOString(),
      ...(revisionQuote
        ? { revisionOf: revisionQuote.id, revisionNumber: (Number(revisionQuote.revisionNumber) || 1) + 1 }
        : { revisionNumber: 1 }),
    };
    await onRun(async () => {
      await addDoc(collection(db, 'quotes'), quote);
      setModal(false);
      setRevisionQuote(null);
    });
  }

  async function approveQuoteItem(quote) {
    await onRun(() => approveQuote(
      quote,
      user.uid,
      profile?.name || user.email,
    ), undefined, {
      action: 'approve',
      entity: 'quote',
      entityId: quote.id,
      sourceScreen: 'orcamentos',
      summary: `Aprovou o orçamento de ${quote.customer} para ${quote.productName}.`,
    });
  }

  async function rejectQuoteItem(quote) {
    if (!window.confirm(`Recusar o orçamento de ${quote.customer}? Ele continuará no histórico e poderá ser revisado depois.`)) return;
    await onRun(() => rejectQuote(quote, user.uid, profile?.name || user.email), undefined, {
      action: 'reject',
      entity: 'quote',
      entityId: quote.id,
      sourceScreen: 'orcamentos',
      summary: `Recusou o orçamento de ${quote.customer} para ${quote.productName}.`,
    });
  }

  async function removeRejectedQuote(quote) {
    if (!window.confirm(`Excluir permanentemente o orçamento recusado de ${quote.customer}?`)) return;
    await onRun(() => deleteRejectedQuote(quote.id), undefined, {
      action: 'delete',
      entity: 'quote',
      entityId: quote.id,
      sourceScreen: 'orcamentos',
      summary: `Excluiu o orçamento recusado de ${quote.customer} para ${quote.productName}.`,
    });
  }

  async function concludeQuote(quote) {
    if (isQuoteExpired(quote)) {
      await onRun(async () => { throw new Error('O orçamento venceu e não pode ser registrado como venda.'); });
      return;
    }
    if (hasExceededStock(quote)) {
      await onRun(async () => { throw new Error('Atenção! A quantidade selecionada é superior ao valor em estoque'); });
      return;
    }
    if (Number(quote.unitPrice) < Number(quote.unitCost)) {
      setBelowCostQuote(quote);
      return;
    }
    await finalizeQuote(quote, '');
  }

  async function authorizeBelowCost(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (await finalizeQuote(belowCostQuote, String(data.get('justification')).trim())) setBelowCostQuote(null);
  }

  async function finalizeQuote(quote, justification) {
    if (!quote) return false;
    if (isQuoteExpired(quote)) {
      return onRun(async () => { throw new Error('O orçamento venceu e não pode ser registrado como venda.'); });
    }
    if (hasExceededStock(quote)) {
      return onRun(async () => { throw new Error('Atenção! A quantidade selecionada é superior ao valor em estoque'); });
    }
    if (Number(quote.unitPrice) < Number(quote.unitCost) && justification.length < 10) {
      return onRun(async () => { throw new Error('Justificativa obrigatória: informe pelo menos 10 caracteres para liberar esta venda.'); });
    }
    return onRun(() => finalizeQuoteSale(
      quote,
      justification,
      user.uid,
      profile?.name || user.email,
    ), undefined, {
      action: 'finalize',
      entity: 'quote',
      entityId: quote.id,
      sourceScreen: 'orcamentos',
      summary: `Registrou a venda do orçamento de ${quote.customer} para ${quote.productName}.`,
    });
  }

  function quoteSummary(quote) {
    return [
      `Orçamento para ${quote.customer}`,
      `Produto: ${quote.productName}`,
      `Quantidade: ${quote.quantity}`,
      `Preço unitário líquido: ${money(quote.unitPrice)}`,
      `Desconto: ${Number(quote.discountPercent) || 0}% (${money(quote.discountAmount)})`,
      `Total: ${money(quote.total)}`,
      `Forma de pagamento: ${quote.paymentMethod || 'A combinar'}`,
      `Condição de pagamento: ${quote.paymentTerms || 'A combinar'}`,
      `Data: ${dateLabel(quote.createdAt)} · Válido até: ${dateOnlyLabel(quote.validUntil)}`,
    ].join('\n');
  }

  async function openShareDialog(quote) {
    setShareQuote(quote);
    setShareRecipientId('');
    setShareText(quoteSummary(quote));
    setShareError('');
    setContactsLoading(true);
    try {
      const recipients = demoMode
        ? (profiles || []).filter((person) => person.id !== user.uid && canChat(person))
          .map((person) => ({ id: person.id, name: person.name || person.email }))
        : await listChatContacts();
      setShareContacts(recipients);
      if (!recipients.length) setShareError('Não há membros ativos autorizados ao chat para receber este orçamento.');
    } catch (issue) {
      setShareError(userError(issue));
    } finally {
      setContactsLoading(false);
    }
  }

  async function shareQuoteByChat(event) {
    event.preventDefault();
    const text = shareText.trim();
    if (!shareQuote || !shareRecipientId || !text || sharing) return;
    setSharing(true);
    const succeeded = await onRun(() => sendChatMessage({
      senderId: user.uid,
      senderName: profile?.name || user.email,
      recipientId: shareRecipientId,
      text,
      messageId: doc(collection(db, 'chatMessages')).id,
    }), undefined, {
      action: 'share',
      entity: 'quote',
      entityId: shareQuote.id,
      sourceScreen: 'orcamentos',
      summary: `Compartilhou o orçamento de ${shareQuote.customer} com um membro da equipe pelo chat.`,
    });
    if (succeeded) setShareQuote(null);
    setSharing(false);
  }

  async function confirmOutOfTermCancel(event) {
    event.preventDefault();
    if (!outOfTermQuote) return;
    const succeeded = await onRun(
      () => cancelQuoteOutOfTerm(
        outOfTermQuote,
        outOfTermReason,
        user.uid,
        profile?.name || user.email,
      ),
      undefined,
      {
        action: 'cancel_out_of_term',
        entity: 'quote',
        entityId: outOfTermQuote.id,
        sourceScreen: 'orcamentos',
        summary: `Cancelou fora do prazo o orçamento de ${outOfTermQuote.customer} (${outOfTermQuote.productName}): ${outOfTermReason.trim()}.`,
      },
    );
    if (succeeded) {
      setOutOfTermQuote(null);
      setOutOfTermReason('');
    }
  }

  async function confirmExceptionalCancel(event) {
    event.preventDefault();
    if (!exceptionalQuote) return;
    const succeeded = await onRun(
      () => cancelQuoteExceptionally(
        exceptionalQuote,
        exceptionalReason,
        user.uid,
        profile?.name || user.email,
      ),
      undefined,
      {
        action: 'cancel_exceptionally',
        entity: 'quote',
        entityId: exceptionalQuote.id,
        sourceScreen: 'orcamentos',
        summary: `Cancelou excepcionalmente o orçamento de ${exceptionalQuote.customer} (${exceptionalQuote.productName}): ${exceptionalReason.trim()}.`,
      },
    );
    if (succeeded) {
      setExceptionalQuote(null);
      setExceptionalReason('');
    }
  }

  const today = dateOnlyValue(new Date());
  const summaryPeriodStart = summaryPeriod === 'today'
    ? today
    : summaryPeriod === '7days'
      ? dateOnlyValue(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 6))
      : summaryPeriod === 'month'
        ? `${today.slice(0, 7)}-01`
        : summaryPeriod === 'year'
          ? `${today.slice(0, 4)}-01-01`
          : summaryPeriod === 'custom' ? customPeriodStart : '';
  const summaryPeriodEnd = summaryPeriod === 'custom' ? customPeriodEnd : summaryPeriod === 'all' ? '' : today;
  const inSummaryPeriod = (value) => {
    const date = dateFilterValue(value);
    return Boolean(date)
      && (!summaryPeriodStart || date >= summaryPeriodStart)
      && (!summaryPeriodEnd || date <= summaryPeriodEnd);
  };
  const summaryMetrics = [
    { title: 'Realizados', icon: FileText, tone: 'blue', count: quotes.filter((quote) => inSummaryPeriod(quote.createdAt)).length },
    { title: 'Aprovados', icon: Check, tone: 'green', count: quotes.filter((quote) => inSummaryPeriod(quote.approvedAt)).length },
    { title: 'Recusados', icon: Ban, tone: 'red', count: quotes.filter((quote) => inSummaryPeriod(quote.rejectedAt)).length },
    { title: 'Vendidos', icon: ShoppingCart, tone: 'violet', count: quotes.filter((quote) => inSummaryPeriod(quote.soldAt)).length },
    { title: 'Cancelados excepcionalmente', icon: CircleDollarSign, tone: 'amber', count: quotes.filter((quote) => quote.exceptionalCancelled && inSummaryPeriod(quote.exceptionalCancelledAt || quote.createdAt)).length },
  ];
  const sortedQuotes = quotes.slice().sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt));
  const filteredQuotes = sortedQuotes.filter((quote) => {
    const customerMatches = String(quote.customer || '').toLocaleLowerCase('pt-BR').includes(customerFilter.trim().toLocaleLowerCase('pt-BR'));
    const quoteDate = dateFilterValue(quote.createdAt);
    const dateMatches = (!quoteDateFrom || (quoteDate && quoteDate >= quoteDateFrom))
      && (!quoteDateTo || (quoteDate && quoteDate <= quoteDateTo));
    const isCancelled = Boolean(quote.exceptionalCancelled || quote.outOfTermCancelled);
    const expired = isQuoteExpired(quote) && quote.status !== 'effective' && !isCancelled;
    const quoteStatus = quote.exceptionalCancelled ? 'exceptional'
      : quote.outOfTermCancelled ? 'out-of-term'
        : quote.status === 'effective' ? 'sold'
          : quote.status === 'rejected' ? 'rejected'
            : quote.status === 'approved' ? 'approved'
              : expired ? 'expired'
                : quote.status === 'pending' ? 'pending' : 'open';
    return customerMatches && dateMatches && (!statusFilter || quoteStatus === statusFilter);
  });
  const draftProduct = eligibleProducts.find((item) => item.id === quoteDraft.productId);
  const draftExceedsStock = Boolean(
    draftProduct && (asNumber(quoteDraft.quantity) > (Number(draftProduct.stock) || 0)),
  );
  const suggestedUnitPrice = draftProduct
    ? roundMoney(productCost(draftProduct, products, expenses, activeDreReport, materials) * (1 + asNumber(quoteDraft.margin) / 100))
    : 0;
  return <>
    <div className="action-row"><div><h2>Simulação e acompanhamento</h2><p className="muted">Crie, aprove e registre a venda de orçamentos dentro do prazo de validade.</p></div><button className="primary-button" onClick={() => openQuoteForm()}><Plus size={17} /> Novo orçamento</button></div>
    <section className="panel quote-summary">
      <div className="quote-summary-heading"><div><h2>Indicadores de orçamentos</h2><p className="muted">Totais por data de cada etapa do orçamento.</p></div>
        <Field label="Período dos indicadores" className="quote-period-field"><select value={summaryPeriod} onChange={(event) => setSummaryPeriod(event.currentTarget.value)}><option value="today">Hoje</option><option value="7days">Últimos 7 dias</option><option value="month">Este mês</option><option value="year">Este ano</option><option value="all">Todo o período</option><option value="custom">Período específico</option></select></Field>
      </div>
      {summaryPeriod === 'custom' && <div className="quote-custom-period"><Field label="De"><input type="date" value={customPeriodStart} max={customPeriodEnd || undefined} onChange={(event) => setCustomPeriodStart(event.currentTarget.value)} /></Field><Field label="Até"><input type="date" value={customPeriodEnd} min={customPeriodStart || undefined} onChange={(event) => setCustomPeriodEnd(event.currentTarget.value)} /></Field></div>}
      <div className="quote-summary-grid">{summaryMetrics.map(({ title, icon: Icon, tone, count }) => <article className={`quote-summary-card ${tone}`} key={title}><div><Icon size={17} /></div><p>{title}</p><strong>{count}</strong></article>)}</div>
    </section>
    <section className="panel quote-filters">
      <h2>Filtros dos orçamentos</h2>
      <div className="quote-filter-grid">
        <Field label="Cliente"><input type="search" value={customerFilter} onChange={(event) => setCustomerFilter(event.currentTarget.value)} placeholder="Buscar cliente" /></Field>
        <Field label="Data de"><input type="date" value={quoteDateFrom} max={quoteDateTo || undefined} onChange={(event) => setQuoteDateFrom(event.currentTarget.value)} /></Field>
        <Field label="Data até"><input type="date" value={quoteDateTo} min={quoteDateFrom || undefined} onChange={(event) => setQuoteDateTo(event.currentTarget.value)} /></Field>
        <Field label="Status / ações"><select value={statusFilter} onChange={(event) => setStatusFilter(event.currentTarget.value)}><option value="">Todos os status</option><option value="pending">Pendente</option><option value="approved">Aprovado</option><option value="rejected">Recusado</option><option value="sold">Venda registrada</option><option value="exceptional">Cancelado excepcionalmente</option><option value="out-of-term">Cancelado fora do prazo</option><option value="expired">Vencido</option><option value="open">Em aberto</option></select></Field>
      </div>
    </section>
    <div className="quote-info"><Tag size={18} /><span>O preço sugerido considera custo + margem e pode ser editado. Pix é à vista; Cartão e Boleto permitem até 12 parcelas. O desconto é aplicado ao preço unitário e ao total. Se o valor líquido ficar abaixo do custo, será necessária uma justificativa ao registrar a venda.</span></div>
    <section className="quote-cards" aria-label="Orçamentos">
      {filteredQuotes.map((quote) => {
        const isOutOfTermCancelled = Boolean(quote.outOfTermCancelled);
        const isExceptionallyCancelled = Boolean(quote.exceptionalCancelled);
        const isCancelled = isOutOfTermCancelled || isExceptionallyCancelled;
        const expired = isQuoteExpired(quote) && quote.status !== 'effective' && !isCancelled;
        const exceedsStock = hasExceededStock(quote);
        const canCancelOutOfTerm = !isCancelled
          && isQuoteExpired(quote)
          && ['approved', 'effective'].includes(quote.status);
        const canCancelExceptionally = !isCancelled
          && ['approved', 'effective'].includes(quote.status);
        const listUnitPrice = Number(quote.listUnitPrice ?? quote.unitPrice);
        const statusLabel = isExceptionallyCancelled ? 'Cancelado excepcionalmente'
          : isOutOfTermCancelled ? 'Cancelado fora do prazo'
            : quote.status === 'effective' ? 'Venda registrada'
              : quote.status === 'rejected' ? 'Recusado'
                : expired ? 'Vencido'
                  : quote.status === 'approved' ? 'Aprovado'
                    : quote.status === 'pending' ? 'Pendente de aprovação' : 'Em aberto';
        const statusTone = isCancelled || quote.status === 'rejected' || expired ? 'negative'
          : quote.status === 'effective' ? 'complete'
            : quote.status === 'approved' ? 'approved' : 'pending';
        const statusReason = quote.exceptionalCancelReason || quote.outOfTermCancelReason;
        return <article className="quote-card" key={quote.id}>
          <header className="quote-card-header">
            <div className="quote-card-customer">
              <span className="quote-card-label">Cliente</span>
              <strong>{quote.customer}</strong>
              {Number(quote.revisionNumber) > 1 && <small>Revisão {quote.revisionNumber}</small>}
              {quote.customerEmail && <small>{quote.customerEmail}</small>}
            </div>
            <div className="quote-card-status">
              <span className="quote-card-label">Status</span>
              <span className={`quote-status-badge ${statusTone}`}>{statusLabel}</span>
              {statusReason && <small title={statusReason}>{statusReason}</small>}
            </div>
            <div className="quote-card-total">
              <span className="quote-card-label">Valor total</span>
              <strong>{money(quote.total)}</strong>
              {quote.subtotal != null && Number(quote.subtotal) !== Number(quote.total) && <small>Subtotal {money(quote.subtotal)}</small>}
            </div>
          </header>
          <div className="quote-card-details">
            <div className="quote-card-detail">
              <span>Produto</span>
              <strong>{quote.productName}</strong>
            </div>
            <div className="quote-card-detail">
              <span>Datas</span>
              <p><small>Orçamento</small><strong>{dateLabel(quote.createdAt)}</strong></p>
              <p><small>Válido até</small><strong>{dateOnlyLabel(quote.validUntil)}</strong></p>
            </div>
            <div className="quote-card-detail">
              <span>Quantidade e pagamento</span>
              <p><small>Quantidade</small><strong>{quote.quantity}</strong></p>
              <p><small>{quote.paymentMethod || 'Pagamento'}</small><strong>{quote.paymentTerms || '—'}</strong></p>
            </div>
            <div className="quote-card-detail">
              <span>Valores unitários e desconto</span>
              <p><small>Custo unitário</small><strong>{money(quote.unitCost)}</strong></p>
              <p><small>Preço unitário líquido</small><strong>{money(quote.unitPrice)}</strong></p>
              {listUnitPrice !== Number(quote.unitPrice) && <small>Antes do desconto: {money(listUnitPrice)}</small>}
              <p><small>Desconto</small><strong>{Number(quote.discountPercent) || 0}% · {money(quote.discountAmount)}</strong></p>
              {Number(quote.unitPrice) < Number(quote.unitCost) && <small className="warning-text">Preço abaixo do custo</small>}
            </div>
          </div>
          {exceedsStock && quote.status !== 'effective' && !isCancelled && (
            <div className="warning-text" role="alert">Atenção! A quantidade selecionada é superior ao valor em estoque</div>
          )}
          <footer className="quote-card-footer">
            {canChat(profile) && <div className="quote-card-footer-group quote-card-communication" aria-label="Ações de comunicação">
              <button type="button" className="secondary-button" onClick={() => openShareDialog(quote)}><MessageCircle size={14} /> Chat</button>
            </div>}
            <div className="quote-card-footer-group quote-card-management" aria-label="Ações de gestão">
            {quote.status === 'pending' && <button type="button" className="secondary-button quote-preview-button" title="Visualizar em tela" aria-label="Visualizar em tela" onClick={() => setPreviewQuote(quote)}><Monitor size={15} /></button>}
            {['approved', 'effective'].includes(quote.status) && <button type="button" className="secondary-button" onClick={() => exportQuotePdf(quote, profiles, onRun)}><Download size={14} /> Exportar PDF</button>}
            {!isCancelled && !expired && quote.status === 'pending' && <button type="button" className="small-primary" onClick={() => approveQuoteItem(quote)}>Aprovar orçamento</button>}
            {!isCancelled && quote.status === 'pending' && <button type="button" className="secondary-button quote-reject-button" onClick={() => rejectQuoteItem(quote)}><Ban size={14} /> Recusar orçamento</button>}
            {!isCancelled && !expired && quote.status === 'approved' && <button type="button" className="small-primary" disabled={exceedsStock} onClick={() => concludeQuote(quote)}>Registrar venda</button>}
            {canCancelOutOfTerm && <button type="button" className="secondary-button danger-text" onClick={() => { setOutOfTermQuote(quote); setOutOfTermReason(''); }}><Ban size={14} /> Cancelar fora do prazo</button>}
            {canCancelExceptionally && <button type="button" className="secondary-button danger-text" onClick={() => { setExceptionalQuote(quote); setExceptionalReason(''); }}><Ban size={14} /> Cancelar excepcionalmente</button>}
            {!isCancelled && quote.status === 'rejected' && <><button type="button" className="secondary-button" onClick={() => openQuoteForm(quote)}><RotateCcw size={14} /> Revisar orçamento</button><button type="button" className="secondary-button" onClick={() => removeRejectedQuote(quote)}><Trash2 size={14} /> Excluir orçamento</button></>}
            </div>
          </footer>
        </article>;
      })}
      {!filteredQuotes.length && <div className="panel empty-state"><FileText size={26} /><p>{quotes.length ? 'Nenhum orçamento corresponde aos filtros.' : 'Nenhum orçamento criado.'}</p></div>}
    </section>
    {outOfTermQuote && <Modal title="Cancelar orçamento fora do prazo" onClose={() => { setOutOfTermQuote(null); setOutOfTermReason(''); }}><form className="modal-form" onSubmit={confirmOutOfTermCancel}><div className="cost-note"><Ban size={18} /><p><strong>{outOfTermQuote.customer}</strong> · {outOfTermQuote.productName} · vencido em {dateOnlyLabel(outOfTermQuote.validUntil)}. Após confirmar, o orçamento não poderá ser editado.</p></div><Field label="Justificativa obrigatória (mínimo 10 caracteres)"><textarea name="justification" required minLength="10" rows="4" value={outOfTermReason} onChange={(event) => setOutOfTermReason(event.currentTarget.value)} placeholder="Informe o motivo do cancelamento fora do prazo…" autoFocus /></Field><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => { setOutOfTermQuote(null); setOutOfTermReason(''); }}>Voltar</button><button className="primary-button" disabled={outOfTermReason.trim().length < 10}><Ban size={15} /> Confirmar cancelamento</button></div></form></Modal>}
    {exceptionalQuote && <Modal title="Cancelamento excepcional do orçamento" onClose={() => { setExceptionalQuote(null); setExceptionalReason(''); }}><form className="modal-form" onSubmit={confirmExceptionalCancel}><div className="cost-note"><Ban size={18} /><p><strong>{exceptionalQuote.customer}</strong> · {exceptionalQuote.productName}. Este orçamento já foi aprovado ou teve a venda registrada. O cancelamento não poderá ser desfeito.</p></div><Field label="Justificativa obrigatória (mínimo 10 caracteres)"><textarea name="justification" required minLength="10" rows="4" value={exceptionalReason} onChange={(event) => setExceptionalReason(event.currentTarget.value)} placeholder="Informe o motivo do cancelamento excepcional…" autoFocus /></Field><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => { setExceptionalQuote(null); setExceptionalReason(''); }}>Voltar</button><button className="primary-button" disabled={exceptionalReason.trim().length < 10}><Ban size={15} /> Confirmar cancelamento</button></div></form></Modal>}
    {belowCostQuote && <Modal title="Autorizar venda abaixo do custo" onClose={() => setBelowCostQuote(null)}><form className="modal-form" onSubmit={authorizeBelowCost}><div className="cost-note"><ShieldCheck size={18} /><p><strong>{belowCostQuote.productName}</strong> será vendido por {money(belowCostQuote.unitPrice)} por unidade, abaixo do custo de {money(belowCostQuote.unitCost)}. Registre a justificativa para liberar a venda.</p></div><Field label="Justificativa (mínimo 10 caracteres)"><textarea name="justification" required minLength="10" rows="4" autoFocus /></Field><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setBelowCostQuote(null)}>Cancelar</button><button className="primary-button"><ShieldCheck size={16} /> Registrar venda</button></div></form></Modal>}
    {shareQuote && <Modal title="Compartilhar orçamento pelo chat" onClose={() => !sharing && setShareQuote(null)} closeDisabled={sharing}><form className="modal-form" onSubmit={shareQuoteByChat}>
      {shareError && <p className="error-text" role="alert">{shareError}</p>}
      <Field label="Membro da equipe"><select required value={shareRecipientId} onChange={(event) => setShareRecipientId(event.currentTarget.value)} disabled={contactsLoading || !shareContacts.length}><option value="">{contactsLoading ? 'Carregando membros…' : 'Selecione quem receberá'}</option>{shareContacts.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field>
      <Field label="Resumo da mensagem"><textarea value={shareText} onChange={(event) => setShareText(event.currentTarget.value)} required maxLength="2000" rows="8" /></Field>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShareQuote(null)} disabled={sharing}>Cancelar</button><button className="primary-button" disabled={sharing || contactsLoading || !shareRecipientId || !shareText.trim()}><Send size={16} />{sharing ? 'Enviando…' : 'Enviar pelo chat'}</button></div>
    </form></Modal>}
    {previewQuote && <Modal title="Visualizar orçamento" onClose={() => setPreviewQuote(null)} className="quote-preview-modal"><QuotePreview quote={previewQuote} pending={previewQuote.status === 'pending'} /></Modal>}
    {modal && <Modal title={revisionQuote ? 'Revisar orçamento' : 'Criar orçamento'} onClose={() => setModal(false)}><form className="modal-form" onSubmit={saveQuote}>
      {revisionQuote && <div className="quote-info"><RotateCcw size={17} /><span>Será criada uma nova versão pendente. O orçamento recusado continuará preservado no histórico.</span></div>}
      <Field label="Cliente"><input name="customer" value={quoteDraft.customer} onChange={(event) => updateQuoteDraft('customer', event.currentTarget.value)} required placeholder="Nome do cliente" /></Field>
      <Field label="E-mail do cliente (opcional)"><input name="customerEmail" type="email" value={quoteDraft.customerEmail} onChange={(event) => updateQuoteDraft('customerEmail', event.currentTarget.value)} placeholder="cliente@empresa.com" /></Field>
      <Field label="Produto"><select name="productId" required value={quoteDraft.productId} onChange={(event) => updateQuoteDraft('productId', event.currentTarget.value)}><option value="" disabled>Selecione um produto</option>{eligibleProducts.map((item) => <option value={item.id} key={item.id}>{item.name} · custo {money(productCost(item, products, expenses, activeDreReport, materials))} · estoque {item.stock}</option>)}</select></Field>
      <div className="field-grid"><Field label="Quantidade"><input name="quantity" type="number" min="1" step="1" required value={quoteDraft.quantity} onChange={(event) => updateQuoteDraft('quantity', event.currentTarget.value)} /></Field><Field label="Margem desejada (%)"><input name="margin" type="number" min="0" step="0.1" value={quoteDraft.margin} onChange={(event) => updateQuoteDraft('margin', event.currentTarget.value)} /></Field></div>
      {draftExceedsStock && (
        <p className="warning-text" role="alert">Atenção! A quantidade selecionada é superior ao valor em estoque</p>
      )}
      <Field label="Preço unitário antes do desconto (R$)"><input name="unitPrice" type="number" min="0" step="0.01" required value={quoteDraft.unitPrice} onChange={(event) => updateQuoteDraft('unitPrice', event.currentTarget.value)} /></Field>
      <p className="muted">Preço sugerido (custo + margem): <strong>{money(suggestedUnitPrice)}</strong> <button type="button" className="text-button" onClick={() => updateQuoteDraft('unitPrice', String(suggestedUnitPrice))}>Usar preço sugerido</button></p>
      <div className="field-grid"><Field label="Desconto (%)"><input name="discountPercent" type="number" min="0" max="100" step="0.1" value={quoteDraft.discountPercent} onChange={(event) => updateQuoteDraft('discountPercent', event.currentTarget.value)} /></Field><Field label="Validade"><select name="validityDays" value={quoteDraft.validityDays} onChange={(event) => updateQuoteDraft('validityDays', event.currentTarget.value)}><option value="7">7 dias</option><option value="15">15 dias</option><option value="30">30 dias</option><option value="60">60 dias</option></select></Field></div>
      <div className="quote-payment-fields"><Field label="Forma de pagamento"><select name="paymentMethod" value={quoteDraft.paymentMethod} onChange={(event) => updateQuoteDraft('paymentMethod', event.currentTarget.value)}><option value="Pix">Pix</option><option value="Cartão">Cartão</option><option value="Boleto">Boleto</option></select></Field>{quoteDraft.paymentMethod === 'Pix' ? <Field label="Condição de pagamento"><input value="À vista" readOnly /></Field> : <Field label="Condição de pagamento"><select name="installments" value={quoteDraft.installments} onChange={(event) => updateQuoteDraft('installments', event.currentTarget.value)}>{Array.from({ length: 12 }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count} {count === 1 ? 'parcela' : 'parcelas'}</option>)}</select></Field>}</div>
      <div className="cost-note"><Tag size={18} /><p>A data do orçamento será preenchida automaticamente; revisões recebem nova data de cadastro e validade. A validade padrão é de 30 dias e o desconto é aplicado ao total líquido.</p></div>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModal(false)}>Cancelar</button><button className="primary-button"><FileText size={16} /> {revisionQuote ? 'Criar nova versão' : 'Salvar orçamento'}</button></div>
    </form></Modal>}
  </>;
}


function SalesPage({ sales, quotes = [], profiles = [], onRun, user, profile }) {
  const [period, setPeriod] = useState('month');
  const today = dateOnlyValue(new Date());
  const [customStart, setCustomStart] = useState(`${today.slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(today);
  const [customerFilter, setCustomerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [shareSale, setShareSale] = useState(null);
  const [shareContacts, setShareContacts] = useState([]);
  const [shareRecipientId, setShareRecipientId] = useState('');
  const [shareText, setShareText] = useState('');
  const [shareError, setShareError] = useState('');
  const [contactsLoading, setContactsLoading] = useState(false);
  const [sharing, setSharing] = useState(false);

  const periodRange = useMemo(() => {
    const now = new Date();
    if (period === 'today') return [today, today];
    if (period === '7days') {
      const from = new Date(now);
      from.setDate(from.getDate() - 6);
      return [dateOnlyValue(from), today];
    }
    if (period === 'month') return [`${today.slice(0, 7)}-01`, today];
    if (period === 'year') return [`${today.slice(0, 4)}-01-01`, today];
    if (period === 'custom') return [customStart, customEnd];
    return ['', ''];
  }, [period, today, customStart, customEnd]);
  const [periodStart, periodEnd] = periodRange;
  const isCancelledSale = (sale) => isSaleInvoiceCancelled(sale)
    || Boolean(sale.quoteOutOfTermCancelled || sale.quoteExceptionallyCancelled
      || (quotes || []).some((quote) => quote.saleId === sale.id && (quote.outOfTermCancelled || quote.exceptionalCancelled))
      || (quotes || []).some((quote) => quote.id === sale.quoteId && (quote.outOfTermCancelled || quote.exceptionalCancelled)));

  const filteredSales = sales.filter((sale) => {
    const saleDate = dateFilterValue(sale.createdAt || sale.soldAt);
    const dateMatches = (!periodStart || (saleDate && saleDate >= periodStart))
      && (!periodEnd || (saleDate && saleDate <= periodEnd));
    const customerMatches = String(sale.customer || '').toLocaleLowerCase('pt-BR').includes(customerFilter.trim().toLocaleLowerCase('pt-BR'));
    const belowCost = Number(sale.unitPrice) < Number(sale.unitCost);
    const cancelled = isCancelledSale(sale);
    const statusMatches = !statusFilter
      || (statusFilter === 'cancelled' && cancelled)
      || (statusFilter === 'below-cost' && belowCost)
      || (statusFilter === 'completed' && !cancelled);
    return dateMatches && customerMatches && statusMatches;
  }).slice().sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt));

  const total = filteredSales.reduce((sum, sale) => sum + (Number(sale.total) || 0), 0);
  const cancelledCount = filteredSales.filter(isCancelledSale).length;
  const belowCostCount = filteredSales.filter((sale) => Number(sale.unitPrice) < Number(sale.unitCost)).length;
  const salesSummary = [
    { title: 'Faturamento registrado', value: money(total), icon: BadgeDollarSign, tone: 'green' },
    { title: 'Vendas concluídas', value: filteredSales.length - cancelledCount, icon: Check, tone: 'green' },
    { title: 'Vendas realizadas', value: filteredSales.length, icon: ShoppingCart, tone: 'blue' },
    { title: 'Vendas canceladas', value: cancelledCount, icon: Ban, tone: 'red' },
    { title: 'Abaixo do preço de custo', value: belowCostCount, icon: CircleDollarSign, tone: 'amber' },
  ];

  const saleSummaryText = (sale) => [
    `Venda: ${sale.productName || 'Produto'}`,
    `Cliente: ${sale.customer || '—'}`,
    `Data: ${dateLabel(sale.createdAt || sale.soldAt)}`,
    `Quantidade: ${sale.quantity || 0}`,
    `Valor unitário: ${money(sale.unitPrice)}`,
    `Total: ${money(sale.total)}`,
  ].join('\n');

  async function openShareSale(sale) {
    setShareSale(sale);
    setShareRecipientId('');
    setShareText(saleSummaryText(sale));
    setShareError('');
    setContactsLoading(true);
    try {
      const recipients = demoMode
        ? (profiles || []).filter((person) => person.id !== user.uid && canChat(person))
          .map((person) => ({ id: person.id, name: person.name || person.email }))
        : await listChatContacts();
      setShareContacts(recipients);
      if (!recipients.length) setShareError('Não há membros ativos autorizados ao chat para receber esta venda.');
    } catch (issue) {
      setShareError(userError(issue));
    } finally {
      setContactsLoading(false);
    }
  }

  async function shareSaleByChat(event) {
    event.preventDefault();
    const text = shareText.trim();
    if (!shareSale || !shareRecipientId || !text || sharing) return;
    setSharing(true);
    const succeeded = await onRun(() => sendChatMessage({
      senderId: user.uid,
      senderName: profile?.name || user.email,
      recipientId: shareRecipientId,
      text,
      messageId: doc(collection(db, 'chatMessages')).id,
    }), undefined, {
      action: 'share',
      entity: 'sale',
      entityId: shareSale.id,
      sourceScreen: 'vendas',
      summary: `Compartilhou a venda de ${shareSale.customer} com um membro da equipe pelo chat.`,
    });
    if (succeeded) setShareSale(null);
    setSharing(false);
  }

  async function exportSales(format) {
    const rows = filteredSales.map((sale) => ({
      Produto: sale.productName || '',
      Cliente: sale.customer || '',
      Data: dateLabel(sale.createdAt || sale.soldAt),
      Quantidade: sale.quantity || 0,
      'Valor unitário': Number(sale.unitPrice) || 0,
      Total: Number(sale.total) || 0,
      Observação: Number(sale.unitPrice) < Number(sale.unitCost) ? `Abaixo do custo · ${sale.justification || ''}` : 'Dentro do custo',
      Status: isCancelledSale(sale) ? 'Cancelada' : 'Concluída',
    }));
    await onRun(async () => {
      if (format === 'pdf') {
        const { jsPDF } = await import('jspdf');
        const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
        pdf.setProperties({ title: 'Relatório de vendas', author: 'Atrativa' });
        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();
        const margin = 14;
        const contentWidth = pageWidth - margin * 2;
        const navy = [28, 52, 89];
        const green = [58, 156, 116];
        const blue = [69, 111, 206];
        const red = [192, 112, 89];
        const amber = [216, 146, 48];
        const text = [52, 64, 84];
        const muted = [139, 148, 163];
        const border = [230, 234, 240];

        const drawHeader = () => {
          pdf.setFillColor(...navy);
          pdf.rect(0, 0, pageWidth, 34, 'F');
          pdf.setTextColor(255, 255, 255);
          pdf.setFont('helvetica', 'bold');
          pdf.setFontSize(20);
          pdf.text('ATRATIVA', margin, 17);
          pdf.setFontSize(11);
          pdf.text('RELATÓRIO DE VENDAS', pageWidth - margin, 15, { align: 'right' });
          pdf.setFont('helvetica', 'normal');
          pdf.setFontSize(8);
          pdf.text(`Período: ${periodStart ? dateOnlyLabel(periodStart) : 'Todo o período'} a ${periodEnd ? dateOnlyLabel(periodEnd) : 'Hoje'}`, pageWidth - margin, 23, { align: 'right' });
          pdf.setTextColor(...text);
        };
        const drawFooter = (pageNumber) => {
          pdf.setDrawColor(...border);
          pdf.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
          pdf.setFont('helvetica', 'normal');
          pdf.setFontSize(8);
          pdf.setTextColor(...muted);
          pdf.text('Atrativa · Gestão e Precificação', margin, pageHeight - 7);
          pdf.text(`Página ${pageNumber}`, pageWidth - margin, pageHeight - 7, { align: 'right' });
        };

        drawHeader();
        const summaryCards = [
          ['Faturamento', money(total), green],
          ['Concluídas', String(filteredSales.length - cancelledCount), blue],
          ['Realizadas', String(filteredSales.length), navy],
          ['Canceladas', String(cancelledCount), red],
          ['Abaixo do custo', String(belowCostCount), amber],
        ];
        const cardGap = 4;
        const cardWidth = (contentWidth - cardGap * (summaryCards.length - 1)) / summaryCards.length;
        summaryCards.forEach(([label, value, color], index) => {
          const x = margin + index * (cardWidth + cardGap);
          pdf.setFillColor(249, 250, 252);
          pdf.setDrawColor(...border);
          pdf.roundedRect(x, 41, cardWidth, 24, 2.5, 2.5, 'FD');
          pdf.setFillColor(...color);
          pdf.roundedRect(x, 41, 3, 24, 1.5, 1.5, 'F');
          pdf.setFont('helvetica', 'normal');
          pdf.setFontSize(8);
          pdf.setTextColor(...muted);
          pdf.text(String(label), x + 7, 49);
          pdf.setFont('helvetica', 'bold');
          pdf.setFontSize(12);
          pdf.setTextColor(...text);
          pdf.text(String(value), x + 7, 58);
        });

        const columns = [
          { label: 'Produto', width: 56, align: 'left' },
          { label: 'Cliente', width: 50, align: 'left' },
          { label: 'Data', width: 24, align: 'center' },
          { label: 'Qtd.', width: 16, align: 'center' },
          { label: 'Valor unitário', width: 34, align: 'right' },
          { label: 'Total', width: 34, align: 'right' },
          { label: 'Status', width: 32, align: 'center' },
          { label: 'Observação', width: 46, align: 'left' },
        ];
        let y = 73;
        let pageNumber = 1;
        const drawTableHeader = () => {
          pdf.setFillColor(...navy);
          pdf.roundedRect(margin, y, contentWidth, 10, 1.5, 1.5, 'F');
          pdf.setTextColor(255, 255, 255);
          pdf.setFont('helvetica', 'bold');
          pdf.setFontSize(8);
          let x = margin;
          columns.forEach((column) => {
            const textX = column.align === 'right' ? x + column.width - 3
              : column.align === 'center' ? x + column.width / 2
                : x + 3;
            pdf.text(column.label, textX, y + 6.5, { align: column.align });
            x += column.width;
          });
          y += 10;
        };
        drawTableHeader();

        rows.forEach((row, index) => {
          if (y > pageHeight - 18) {
            drawFooter(pageNumber);
            pdf.addPage();
            pageNumber += 1;
            drawHeader();
            y = 42;
            drawTableHeader();
          }
          const rowHeight = 13;
          pdf.setFillColor(index % 2 === 0 ? 255 : 248, index % 2 === 0 ? 255 : 250, index % 2 === 0 ? 255 : 252);
          pdf.rect(margin, y, contentWidth, rowHeight, 'F');
          pdf.setDrawColor(...border);
          pdf.line(margin, y + rowHeight, margin + contentWidth, y + rowHeight);
          pdf.setTextColor(...text);
          pdf.setFont('helvetica', 'normal');
          pdf.setFontSize(7.5);
          const values = [
            row.Produto,
            row.Cliente,
            row.Data,
            String(row.Quantidade),
            money(row['Valor unitário']),
            money(row.Total),
            row.Status,
            row.Observação,
          ];
          let x = margin;
          values.forEach((value, columnIndex) => {
            const column = columns[columnIndex];
            const textX = column.align === 'right' ? x + column.width - 3
              : column.align === 'center' ? x + column.width / 2
                : x + 3;
            const line = pdf.splitTextToSize(String(value || '—'), column.width - 6);
            pdf.text(line.slice(0, 2), textX, y + 5.5, { align: column.align });
            x += column.width;
          });
          y += rowHeight;
        });
        drawFooter(pageNumber);
        pdf.save('relatorio-vendas.pdf');
      } else {
        const XLSX = await import('@e965/xlsx');
        const worksheet = XLSX.utils.json_to_sheet(rows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Vendas');
        XLSX.writeFile(workbook, 'relatorio-vendas.xls', { bookType: 'xls', type: 'binary' });
      }
    });
  }

  return <>
    <section className="panel sales-period-panel">
      <div className="sales-period-heading"><div><h2>Indicadores de vendas</h2><p className="muted">O período selecionado aplica-se ao painel e ao histórico.</p></div><Field label="Período" className="sales-period-field"><select value={period} onChange={(event) => setPeriod(event.currentTarget.value)}><option value="today">Hoje</option><option value="7days">Últimos 7 dias</option><option value="month">Este mês</option><option value="year">Este ano</option><option value="all">Todo o período</option><option value="custom">Período específico</option></select></Field></div>
      {period === 'custom' && <div className="sales-custom-period"><Field label="De"><input type="date" value={customStart} max={customEnd || undefined} onChange={(event) => setCustomStart(event.currentTarget.value)} /></Field><Field label="Até"><input type="date" value={customEnd} min={customStart || undefined} onChange={(event) => setCustomEnd(event.currentTarget.value)} /></Field></div>}
      <div className="sales-summary-grid">{salesSummary.map(({ title, value, icon: Icon, tone }) => <article className={`sales-summary-card ${tone}`} key={title}><div className="metric-icon"><Icon size={17} /></div><p>{title}</p><strong>{value}</strong></article>)}</div>
    </section>
    <section className="panel table-panel">
      <div className="panel-heading sales-table-heading"><div><h2>Histórico de vendas</h2><p className="muted">Somente vendas efetivamente concluídas a partir dos orçamentos.</p></div><div className="sales-export-actions"><button type="button" className="secondary-button" onClick={() => exportSales('pdf')}><Download size={14} /> Exportar PDF</button><button type="button" className="secondary-button" onClick={() => exportSales('xls')}><Download size={14} /> Exportar XLS</button></div></div>
      <div className="sales-table-filters"><Field label="Cliente"><input type="search" value={customerFilter} onChange={(event) => setCustomerFilter(event.currentTarget.value)} placeholder="Buscar cliente" /></Field><Field label="Status"><select value={statusFilter} onChange={(event) => setStatusFilter(event.currentTarget.value)}><option value="">Todas as vendas</option><option value="completed">Concluídas</option><option value="cancelled">Canceladas</option><option value="below-cost">Abaixo do custo</option></select></Field></div>
      <SalesTable sales={filteredSales} empty="Nenhuma venda corresponde aos filtros selecionados." onChat={openShareSale} canChatShare={canChat(profile)} />
    </section>
    {shareSale && <Modal title="Compartilhar venda pelo chat" onClose={() => !sharing && setShareSale(null)} closeDisabled={sharing}><form className="modal-form" onSubmit={shareSaleByChat}>
      {shareError && <p className="error-text" role="alert">{shareError}</p>}
      <Field label="Membro da equipe"><select required value={shareRecipientId} onChange={(event) => setShareRecipientId(event.currentTarget.value)} disabled={contactsLoading || !shareContacts.length}><option value="">{contactsLoading ? 'Carregando membros…' : 'Selecione quem receberá'}</option>{shareContacts.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field>
      <Field label="Resumo da mensagem"><textarea value={shareText} onChange={(event) => setShareText(event.currentTarget.value)} required maxLength="2000" rows="8" /></Field>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShareSale(null)} disabled={sharing}>Cancelar</button><button className="primary-button" disabled={sharing || contactsLoading || !shareRecipientId || !shareText.trim()}><Send size={16} />{sharing ? 'Enviando…' : 'Enviar pelo chat'}</button></div>
    </form></Modal>}
  </>;
}

function BillingPage({ sales, quotes, profiles, onRun, user, profile }) {
  const [invoiceSale, setInvoiceSale] = useState(null);
  const [previewQuote, setPreviewQuote] = useState(null);
  const [invoiceMode, setInvoiceMode] = useState('validate');
  const [invoiceKey, setInvoiceKey] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceError, setInvoiceError] = useState('');
  const [invoiceNotice, setInvoiceNotice] = useState('');
  const [customerFilter, setCustomerFilter] = useState('');
  const [saleDateFrom, setSaleDateFrom] = useState('');
  const [saleDateTo, setSaleDateTo] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState('');
  const [summaryPeriod, setSummaryPeriod] = useState('month');
  const [customPeriodStart, setCustomPeriodStart] = useState(`${dateOnlyValue(new Date()).slice(0, 7)}-01`);
  const [customPeriodEnd, setCustomPeriodEnd] = useState(dateOnlyValue(new Date()));
  const validKey = isValidInvoiceAccessKey(invoiceKey);
  const validInvoiceNumber = isInvoiceNumberProvided(invoiceNumber);
  const cancelledQuoteMap = new Map(
    (quotes || [])
      .filter((quote) => quote.outOfTermCancelled)
      .map((quote) => [quote.id, quote]),
  );
  const exceptionallyCancelledQuoteMap = new Map(
    (quotes || [])
      .filter((quote) => quote.exceptionalCancelled)
      .map((quote) => [quote.id, quote]),
  );
  const invoiceRows = sales.map((sale) => {
    const validated = isSaleInvoiceValidated(sale);
    const cancelled = isSaleInvoiceCancelled(sale);
    const linkedCancelledQuote = sale.quoteOutOfTermCancelled
      || cancelledQuoteMap.has(sale.quoteId)
      || (quotes || []).some((quote) => quote.outOfTermCancelled && quote.saleId === sale.id);
    const linkedExceptionalCancellation = sale.quoteExceptionallyCancelled
      || exceptionallyCancelledQuoteMap.has(sale.quoteId)
      || (quotes || []).some((quote) => quote.exceptionalCancelled && quote.saleId === sale.id);
    const mustCancelEmittedInvoice = (linkedCancelledQuote || linkedExceptionalCancellation) && validated && !cancelled;
    const blockEmissionDueToQuoteCancel = (linkedCancelledQuote || linkedExceptionalCancellation) && !validated && !cancelled;
    const status = cancelled ? 'cancelled'
      : mustCancelEmittedInvoice ? 'cancellation-pending'
        : blockEmissionDueToQuoteCancel ? 'blocked'
          : validated ? 'validated' : 'pending';
    return {
      sale, validated, cancelled, linkedExceptionalCancellation,
      mustCancelEmittedInvoice, blockEmissionDueToQuoteCancel, status,
    };
  }).sort((a, b) => timeValue(b.sale.createdAt || b.sale.soldAt) - timeValue(a.sale.createdAt || a.sale.soldAt));
  const today = dateOnlyValue(new Date());
  const summaryPeriodStart = summaryPeriod === 'today'
    ? today
    : summaryPeriod === '7days'
      ? dateOnlyValue(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 6))
      : summaryPeriod === 'month'
        ? `${today.slice(0, 7)}-01`
        : summaryPeriod === 'year'
          ? `${today.slice(0, 4)}-01-01`
          : summaryPeriod === 'custom' ? customPeriodStart : '';
  const summaryPeriodEnd = summaryPeriod === 'custom' ? customPeriodEnd : summaryPeriod === 'all' ? '' : today;
  const inSummaryPeriod = (sale) => {
    if (summaryPeriod === 'all') return true;
    const date = dateFilterValue(sale.createdAt || sale.soldAt);
    return Boolean(date)
      && (!summaryPeriodStart || date >= summaryPeriodStart)
      && (!summaryPeriodEnd || date <= summaryPeriodEnd);
  };
  const summaryRows = invoiceRows.filter(({ sale }) => inSummaryPeriod(sale));
  const total = summaryRows.reduce((sum, { sale }) => sum + (Number(sale.total) || 0), 0);
  const validatedSales = summaryRows.filter(({ validated, cancelled }) => validated && !cancelled);
  const pendingSales = summaryRows.filter(({ status }) => status === 'pending').length;
  const cancelledSales = summaryRows.filter(({ cancelled }) => cancelled).length;
  const pendingCancellationSales = summaryRows.filter(({ mustCancelEmittedInvoice }) => mustCancelEmittedInvoice).length;
  const filteredInvoiceRows = invoiceRows.filter(({ sale, status }) => {
    const customerMatches = String(sale.customer || '').toLocaleLowerCase('pt-BR').includes(customerFilter.trim().toLocaleLowerCase('pt-BR'));
    const saleDate = dateFilterValue(sale.createdAt || sale.soldAt);
    const dateMatches = (!saleDateFrom || (saleDate && saleDate >= saleDateFrom))
      && (!saleDateTo || (saleDate && saleDate <= saleDateTo));
    return customerMatches && dateMatches && (!invoiceStatusFilter || status === invoiceStatusFilter);
  });
  function openInvoice(sale, mode = 'validate') {
    setInvoiceSale(sale);
    setInvoiceMode(mode);
    if (mode === 'cancel') {
      setInvoiceKey(isSaleInvoiceCancelled(sale) ? sale.invoiceCancellationAccessKey || '' : '');
      setInvoiceNumber(isSaleInvoiceCancelled(sale) ? String(sale.invoiceCancellationNumber || '') : '');
    } else {
      setInvoiceKey(sale.invoiceAccessKey || '');
      setInvoiceNumber(String(sale.invoiceNumber || ''));
    }
    setInvoiceError('');
    setInvoiceNotice('');
  }

  function closeInvoice() {
    setInvoiceSale(null);
    setInvoiceMode('validate');
    setInvoiceKey('');
    setInvoiceNumber('');
    setInvoiceError('');
    setInvoiceNotice('');
  }

  function updateInvoiceKey(value) {
    setInvoiceKey(value.replace(/\D/g, ''));
    setInvoiceError('');
    setInvoiceNotice('');
  }

  async function consultSefaz() {
    if (!validKey) {
      setInvoiceError('Informe uma chave de acesso com exatamente 44 dígitos.');
      return;
    }
    const portal = window.open('https://sat.sef.sc.gov.br/tax.NET/Sat.NFe.Web/Consultas/ConsultaPublicaNFe.aspx?amb=PROD', '_blank');
    if (!portal) {
      setInvoiceError('Não foi possível abrir o portal. Permita pop-ups para consultar a SEF/SC.');
      return;
    }
    portal.opener = null;
    setInvoiceError('');
    try {
      await navigator.clipboard.writeText(invoiceKey);
      setInvoiceNotice('Consulta pública aberta em outra aba. A chave foi copiada para informar no portal.');
    } catch {
      setInvoiceNotice('Consulta pública aberta em outra aba. Copie a chave acima e informe-a no portal.');
    }
  }

  async function saveInvoice(event) {
    event.preventDefault();
    if (invoiceMode === 'consult') return;
    const cancelling = invoiceMode === 'cancel';
    if (!validKey) {
      setInvoiceError(`Informe uma chave de acesso${cancelling ? ' da NF de cancelamento' : ''} com exatamente 44 dígitos.`);
      return;
    }
    if (!validInvoiceNumber) {
      setInvoiceError(`Informe o número ${cancelling ? 'da NF de cancelamento' : 'da nota fiscal'}.`);
      return;
    }
    if (cancelling && (!isSaleInvoiceValidated(invoiceSale) || isSaleInvoiceCancelled(invoiceSale))) {
      setInvoiceError('Somente uma NF validada e ainda não cancelada pode ser cancelada.');
      return;
    }
    const action = cancelling
      ? () => cancelSaleInvoice(invoiceSale.id, invoiceKey, String(invoiceNumber || '').trim(), user.uid, profile.name || user.email)
      : () => registerSaleInvoice(invoiceSale.id, invoiceKey, String(invoiceNumber || '').trim(), user.uid, profile.name || user.email);
    const saved = await onRun(
      action,
      setInvoiceError,
      {
        action: cancelling ? 'cancel' : 'validate',
        entity: 'sale',
        entityId: invoiceSale.id,
        sourceScreen: 'faturamento',
        summary: cancelling
          ? `Registrou o cancelamento da NF ${String(invoiceNumber || '').trim()} da venda de ${invoiceSale.customer || invoiceSale.productName} (chave final ${invoiceKey.slice(-4)}).`
          : `Registrou a NF ${String(invoiceNumber || '').trim()} para a venda de ${invoiceSale.customer || invoiceSale.productName} (chave final ${invoiceKey.slice(-4)}).`,
      },
    );
    if (saved) closeInvoice();
  }

  return <>
    <div className="welcome-row"><div><h2>Notas fiscais das vendas</h2><p className="muted">Vendas registradas a partir de orçamentos concluídos.</p></div></div>
    <section className="panel invoice-summary-filter">
      <div className="invoice-summary-heading"><div><h2>Indicadores de faturamento</h2><p className="muted">Os indicadores consideram a data da venda.</p></div>
        <Field label="Período dos indicadores" className="invoice-period-field"><select value={summaryPeriod} onChange={(event) => setSummaryPeriod(event.currentTarget.value)}><option value="today">Hoje</option><option value="7days">Últimos 7 dias</option><option value="month">Este mês</option><option value="year">Este ano</option><option value="all">Todo o período</option><option value="custom">Período específico</option></select></Field>
      </div>
      {summaryPeriod === 'custom' && <div className="invoice-custom-period"><Field label="De"><input type="date" value={customPeriodStart} max={customPeriodEnd || undefined} onChange={(event) => setCustomPeriodStart(event.currentTarget.value)} /></Field><Field label="Até"><input type="date" value={customPeriodEnd} min={customPeriodStart || undefined} onChange={(event) => setCustomPeriodEnd(event.currentTarget.value)} /></Field></div>}
      <div className="metric-grid billing-metric-grid">
        <article className="metric-card"><div className="metric-icon green"><BadgeDollarSign size={19} /></div><p>Faturamento total</p><strong>{money(total)}</strong><small>{summaryRows.length} vendas no período</small></article>
        <article className="metric-card"><div className="metric-icon blue"><FileText size={19} /></div><p>Notas validadas</p><strong>{validatedSales.length}</strong><small>Com chave de acesso registrada</small></article>
        <article className="metric-card"><div className="metric-icon amber"><ClipboardList size={19} /></div><p>Pendentes de NF</p><strong>{pendingSales}</strong><small>Vendas sem validação registrada</small></article>
        <article className="metric-card"><div className="metric-icon red"><Ban size={19} /></div><p>Notas canceladas</p><strong>{cancelledSales}</strong><small>Cancelamentos registrados</small></article>
        <article className="metric-card"><div className="metric-icon violet"><RotateCcw size={19} /></div><p>Pendentes de cancelamento</p><strong>{pendingCancellationSales}</strong><small>NF de venda ainda não cancelada</small></article>
      </div>
    </section>
    <section className="panel invoice-filters">
      <h2>Filtros de faturamento</h2>
      <div className="invoice-filter-grid">
        <Field label="Cliente"><input type="search" value={customerFilter} onChange={(event) => setCustomerFilter(event.currentTarget.value)} placeholder="Buscar cliente" /></Field>
        <Field label="Data de"><input type="date" value={saleDateFrom} max={saleDateTo || undefined} onChange={(event) => setSaleDateFrom(event.currentTarget.value)} /></Field>
        <Field label="Data até"><input type="date" value={saleDateTo} min={saleDateFrom || undefined} onChange={(event) => setSaleDateTo(event.currentTarget.value)} /></Field>
        <Field label="Status"><select value={invoiceStatusFilter} onChange={(event) => setInvoiceStatusFilter(event.currentTarget.value)}><option value="">Todos os status</option><option value="pending">Pendente de NF</option><option value="validated">NF validada</option><option value="cancellation-pending">Pendente de cancelamento</option><option value="cancelled">NF cancelada</option><option value="blocked">Validação bloqueada</option></select></Field>
      </div>
    </section>
    <section className="panel table-panel invoice-list-panel"><div className="panel-heading"><div><h2>Vendas para faturamento</h2><p className="muted">Informe a chave da nota emitida e confirme sua autorização no portal oficial da SEF/SC.</p></div></div>
      <div className="invoice-cards">
        {filteredInvoiceRows.map(({ sale, validated, cancelled, linkedExceptionalCancellation, mustCancelEmittedInvoice, blockEmissionDueToQuoteCancel }) => {
          const approvedQuote = (quotes || []).find((quote) => quote.id === sale.quoteId || quote.saleId === sale.id);
          const hasApprovedQuote = approvedQuote
            && (approvedQuote.approvedAt || ['approved', 'effective'].includes(approvedQuote.status));
          const statusLabel = cancelled ? 'NF cancelada'
            : mustCancelEmittedInvoice ? 'Pendente de cancelamento'
              : blockEmissionDueToQuoteCancel ? 'Orçamento cancelado — validação de NF bloqueada'
                : validated ? 'NF validada' : 'Pendente de NF';
          const statusTone = cancelled ? 'cancelled'
            : mustCancelEmittedInvoice || blockEmissionDueToQuoteCancel ? 'warning'
              : validated ? 'validated' : 'pending';
          const protocolOrCancellation = cancelled
            ? `Cancelamento registrado${sale.invoiceCancellationNumber ? ` · NF ${sale.invoiceCancellationNumber}` : ''}`
            : mustCancelEmittedInvoice ? 'Cancelamento pendente'
              : sale.invoiceAccessKey ? `Chave final ${String(sale.invoiceAccessKey).slice(-4)}` : '—';
          return <article className="invoice-card" key={sale.id}>
            <header className="invoice-card-header">
              <div className="invoice-card-customer">
                <strong>{sale.customer || '—'}</strong>
                <span>·</span>
                <strong>{sale.productName || 'Produto não informado'}</strong>
              </div>
              <span className={`invoice-card-status ${statusTone}`} role={mustCancelEmittedInvoice || blockEmissionDueToQuoteCancel ? 'alert' : undefined}>
                {validated && !cancelled && !mustCancelEmittedInvoice ? <Check size={14} /> : null}
                {statusLabel}
              </span>
              <strong className="invoice-card-total">{money(sale.total)}</strong>
            </header>
            <div className="invoice-card-details">
              <div className="invoice-card-field"><span>Data da venda</span><strong>{dateLabel(sale.createdAt || sale.soldAt)}</strong></div>
              <div className="invoice-card-field"><span>Nº NF</span><strong>{sale.invoiceNumber || '—'}</strong>{cancelled && sale.invoiceCancellationNumber && <small>Cancelamento: NF {sale.invoiceCancellationNumber}</small>}</div>
              <div className="invoice-card-field"><span>Protocolo / cancelamento</span><strong>{protocolOrCancellation}</strong></div>
            </div>
            {linkedExceptionalCancellation && !cancelled && <div className="invoice-card-warning" role="alert"><strong>Aviso:</strong> Este orçamento teve um cancelamento excepcional. {validated ? 'A nota fiscal precisa ser cancelada.' : 'A validação da nota fiscal está bloqueada.'}</div>}
            <footer className="invoice-card-footer">
              <div className="invoice-card-actions invoice-card-actions-secondary" aria-label="Consulta e documentos">
                <button type="button" className="secondary-button" onClick={() => openInvoice(sale, validated ? 'consult' : 'validate')}><ShieldCheck size={15} /> Consultar SEF/SC</button>
                {hasApprovedQuote && <button type="button" className="secondary-button invoice-preview-button" title="Visualizar em tela" aria-label="Visualizar orçamento em tela" onClick={() => setPreviewQuote(approvedQuote)}><Monitor size={15} /></button>}
                {hasApprovedQuote && <button type="button" className="secondary-button" onClick={() => exportQuotePdf(approvedQuote, profiles, onRun, 'faturamento')}><Download size={14} /> Exportar PDF</button>}
              </div>
              <div className="invoice-card-actions invoice-card-actions-primary" aria-label="Ações de faturamento">
                <button type="button" className="primary-button invoice-validate-button" onClick={() => openInvoice(sale)} disabled={validated || cancelled || blockEmissionDueToQuoteCancel}><FileText size={15} /> Validar NF</button>
                {validated && !cancelled && <button type="button" className="secondary-button invoice-cancel-button" onClick={() => openInvoice(sale, 'cancel')}><Ban size={14} /> Cancelar NF</button>}
              </div>
            </footer>
          </article>;
        })}
        {!filteredInvoiceRows.length && <div className="empty-state"><ShoppingCart size={26} /><p>{sales.length ? 'Nenhuma venda corresponde aos filtros.' : 'As vendas concluídas dos orçamentos aparecerão aqui.'}</p></div>}
      </div>
    </section>
    {previewQuote && <Modal title="Visualizar orçamento aprovado" onClose={() => setPreviewQuote(null)} className="quote-preview-modal"><QuotePreview quote={previewQuote} /></Modal>}
    {invoiceSale && <Modal title={invoiceMode === 'cancel' ? 'Cancelar NF validada' : invoiceMode === 'consult' ? 'Consultar nota fiscal na SEF/SC' : 'Validar NF'} onClose={closeInvoice} className="invoice-modal">
      <form className="modal-form" onSubmit={saveInvoice}>
        <div className="quote-info"><FileText size={18} /><span><strong>{invoiceSale.customer || invoiceSale.productName}</strong> · {invoiceSale.productName} · {money(invoiceSale.total)}.{invoiceMode === 'cancel' ? ` Informe o número e a chave de acesso da NF de cancelamento (NF original nº ${invoiceSale.invoiceNumber || '—'}).` : ''}</span></div>
        <Field label={invoiceMode === 'cancel' ? 'Número da nota de cancelamento' : 'Número da nota fiscal'}>
          <input value={invoiceNumber} onChange={(event) => { setInvoiceNumber(event.currentTarget.value); setInvoiceError(''); }} readOnly={invoiceMode === 'consult'} required autoComplete="off" inputMode="numeric" placeholder={invoiceMode === 'cancel' ? 'Informe o número da NF de cancelamento' : 'Informe o número da NF'} />
        </Field>
        <Field label={`Chave de acesso da NF-e${invoiceMode === 'cancel' ? ' de cancelamento' : ''} (44 dígitos)`}>
          <input className="invoice-key-input" value={invoiceKey} onChange={(event) => updateInvoiceKey(event.currentTarget.value)} readOnly={invoiceMode === 'consult'} inputMode="numeric" autoComplete="off" placeholder="Digite ou cole a chave de acesso" aria-describedby="invoice-key-hint" aria-invalid={Boolean(invoiceKey) && !validKey} />
        </Field>
        <p id="invoice-key-hint" className={`invoice-key-hint ${invoiceKey && !validKey ? 'error-text' : 'muted'}`}>{invoiceKey.length}/44 dígitos{invoiceKey && !validKey ? ' · a chave deve conter exatamente 44 dígitos numéricos.' : ''}</p>
        <div className="invoice-consultation-note"><ShieldCheck size={17} /><span>A consulta pública será aberta em outra aba. {invoiceMode === 'consult' ? 'A chave registrada será copiada para informar no portal.' : 'O registro fica disponível quando a chave tiver 44 dígitos e o número da nota estiver informado.'}</span></div>
        {invoiceError && <p className="error-text" role="alert">{invoiceError}</p>}
        {invoiceNotice && <p className="success-text" role="status">{invoiceNotice}</p>}
        <button type="button" className="secondary-button invoice-consult-button" onClick={consultSefaz} disabled={!validKey}><ShieldCheck size={16} /> Consultar chave na SEF/SC</button>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={closeInvoice}>Fechar</button>{invoiceMode !== 'consult' && <button className="primary-button" disabled={!validKey || !validInvoiceNumber}><Check size={16} /> {invoiceMode === 'cancel' ? 'Cancelar NF validada' : 'Registrar NF validada'}</button>}</div>
      </form>
    </Modal>}
  </>;
}

function ProfilesPage({ profiles, onRun, user, profile }) {
  const isAdmin = profile.role === 'admin';
  async function updateProfile(person, event) {
    const data = new FormData(event.currentTarget); const permissions = data.getAll('permissions');
    const name = String(data.get('name')).trim();
    const whatsappPhone = normalizePhone(data.get('whatsappPhone'));
    await onRun(() => updateDoc(doc(db, 'profiles', person.id), { name, whatsappPhone, role: person.role === 'analyst' ? 'analyst' : 'custom', permissions, active: data.get('active') === 'on' }), undefined, { action: 'update', entity: 'profile', entityId: person.id, sourceScreen: 'perfis', summary: `Atualizou o perfil de ${name} e suas permissões.` });
  }
  async function updateAdminContact(person, event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name')).trim();
    const whatsappPhone = normalizePhone(data.get('whatsappPhone'));
    await onRun(() => updateDoc(doc(db, 'profiles', person.id), { name, whatsappPhone }), undefined, { action: 'update', entity: 'profile', entityId: person.id, sourceScreen: 'perfis', summary: `Atualizou o contato do administrador ${name}.` });
  }
  async function makeAdmin(person) {
    if (person.id === user.uid) { await onRun(async () => { throw new Error('Não é possível alterar o próprio perfil por esta tela.'); }); return; }
    if (!window.confirm(`Conceder acesso total de administrador a ${person.email}?`)) return;
    await onRun(() => updateDoc(doc(db, 'profiles', person.id), { role: 'admin', permissions: permissionScreens.map((item) => item.id), active: true }), undefined, { action: 'promote', entity: 'profile', entityId: person.id, sourceScreen: 'perfis', summary: `Concedeu acesso de administrador a ${person.email}.` });
  }
  return <><div className="action-row"><div><h2>Usuários e permissões</h2><p className="muted">{isAdmin ? 'Novas contas entram como pendentes. Defina as telas e ative o acesso.' : 'Consulte os perfis cadastrados e suas permissões.'}</p></div></div>
    <div className="cost-note"><ShieldCheck size={19} /><p>O administrador tem acesso total. Analistas podem acessar todas as telas, mas a gestão de perfis permanece restrita ao administrador. {isAdmin ? 'Os demais usuários acessam somente as telas autorizadas.' : 'Esta tela está disponível para consulta.'}</p></div>
    <div className="profile-grid">{profiles.map((person) => <article className="panel profile-card" key={person.id}><div className="profile-card-heading"><div className="avatar">{(person.name || person.email || '?').charAt(0).toUpperCase()}</div><div><strong>{person.name || 'Sem nome'}</strong><small>{person.email} · {person.role === 'admin' ? 'Administrador' : person.role === 'analyst' ? 'Analista' : 'Usuário'}</small></div><span className={`profile-status ${person.active ? 'active' : ''}`}>{person.active ? 'Ativo' : 'Pendente'}</span></div>
      {person.role === 'admin' ? <><div className="admin-badge"><ShieldCheck size={16} /> Administrador · acesso total</div>{isAdmin && person.id === user.uid && <form className="profile-contact-form" onSubmit={(event) => updateAdminContact(person, event)}><Field label="Nome"><input name="name" defaultValue={person.name || ''} required /></Field><Field label="WhatsApp com DDI"><input name="whatsappPhone" type="tel" placeholder="+55 11 99999-9999" defaultValue={person.whatsappPhone || ''} /></Field><button className="secondary-button">Salvar contato</button></form>}</> : isAdmin ? <form onSubmit={(event) => { event.preventDefault(); updateProfile(person, event); }}><Field label="Nome"><input name="name" defaultValue={person.name || ''} required /></Field><Field label="WhatsApp com DDI"><input name="whatsappPhone" type="tel" placeholder="+55 11 99999-9999" defaultValue={person.whatsappPhone || ''} /></Field><div className="permissions-list">{permissionScreens.map((item) => <label key={item.id}><input type="checkbox" name="permissions" value={item.id} defaultChecked={person.permissions?.includes(item.id)} /><span>{item.label}{item.id === 'perfis' ? ' · consulta' : ''}</span></label>)}</div><label className="check-label"><input name="active" type="checkbox" defaultChecked={person.active} /> Acesso ativo</label><div className="profile-actions"><button className="primary-button"><Check size={15} /> Salvar perfil</button><button type="button" className="text-button" onClick={() => makeAdmin(person)}>Tornar administrador</button></div></form> : <div className="profile-readonly-info"><span>{person.role === 'analyst' ? 'Analista · acesso a todas as telas' : `${person.permissions?.length || 0} telas autorizadas`}</span><small>Gerenciamento de perfis restrito ao administrador.</small></div>}
    </article>)}</div>{!profiles.length && <div className="panel empty-state"><Users size={26} /><p>Nenhum perfil cadastrado além do seu.</p></div>}</>;
}

export default App;