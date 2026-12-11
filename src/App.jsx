import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged, signOut,
} from 'firebase/auth';
import {
  addDoc, adjustProductStock, approveQuote, assignQuoteNumber, authenticateDemo, cancelQuoteExceptionally, cancelQuoteOutOfTerm, collection, deleteClient, deleteDoc, deleteIndirectExpense, deleteRejectedQuote, deleteStockReportProduct, doc, finalizeQuoteSale, getDemoAdmin, getDoc,
  ensureFirebaseProfile, importStockBatch, importStockReportBatch, isQuoteExpired, listChatContacts, listChatConversations, listChatMessages, listClients, listHistoryActors, listProfiles, listStockReportProducts, onSnapshot, query, resetDemoData,
  cancelSaleInvoice, registerSaleInvoice, rejectQuote, sendChatMessage, where, writeBatch,
  nextQuoteNumber, saveClient, saveIndirectExpense, saveRateioParameters, serverTimestamp, setDoc, subscribeRateioData, updateDoc,
} from './data.js';
import {
  Activity, ArrowDownToLine, ArrowUpFromLine, BadgeDollarSign, Boxes, Building2,
  Ban, Check, CheckCheck, ChevronDown, CircleDollarSign, ClipboardList, Download, FileText,
  History, LayoutDashboard, LogOut, MessageCircle, Package, Pencil, Plus, Search, Send, ShieldCheck,
  RotateCcw, ShoppingCart, Tag, Trash2, Upload, Users, X, Monitor, TrendingDown, TrendingUp, Target,
} from 'lucide-react';
import { db, demoMode, realtimeSupabase, supabase, supabaseConfigured } from './supabase.js';
import { firebaseAuth, firebaseConfigured } from './firebase.js';
import { parseErpStockFile, parseStockFile, planStockImport } from './stockImport.js';
import { parseStockMovementReport } from './utils/stockReportParser.js';
import { parseDreFile } from './dreImport.js';
import { parseQuotePdf } from './quoteImport.js';
import { parseCnpjCardPdf } from './cnpjCardImport.js';
import { loadDreAttachment, removeDreAttachment, saveDreAttachment } from './dreAttachments.js';
import { FinishedProductsCatalog, MaterialsCatalog } from './StockCatalogs.jsx';
import RateioExpensesPage from './DreExpensesPage.jsx';
import HomePortal from './HomePortal.jsx';
import ProtectedModuleRoute from './ProtectedModuleRoute.jsx';
import { useModulosUsuario } from './useModulosUsuario.js';
import {
  isInvoiceNumberProvided, isSaleInvoiceCancelled, isSaleInvoiceValidated, isValidInvoiceAccessKey,
} from './invoiceAccessKey.js';
import {
  calculateProductUnitCost, DEFAULT_RATEIO_PARAMETERS, removeIndirectExpenseFromList,
  suggestedSellingPrice, upsertIndirectExpense, useRateioIndireto,
} from './rateioIndireto.js';
import { buildDashboardAnalytics, dashboardPeriodOptions } from './dashboardMetrics.js';

const screens = [
  { id: 'painel', label: 'Painel de gestão', icon: LayoutDashboard },
  { id: 'produtos', label: 'Estoque produtos acabados', icon: Package },
  { id: 'cadastro-produto', label: 'Cadastro e composição de custo do produto acabado', navLabel: 'Cadastro e composição', permission: 'produtos', icon: ClipboardList },
  { id: 'estoque', label: 'Estoque de materiais', icon: Boxes },
  { id: 'clientes', label: 'Cadastro de Clientes', icon: Building2 },
  { id: 'orcamentos', label: 'Orçamentos', icon: FileText },
  { id: 'vendas', label: 'Vendas realizadas', icon: ShoppingCart },
  { id: 'faturamento', label: 'Faturamento', icon: BadgeDollarSign },
  { id: 'despesas', label: 'Despesas e DRE', icon: CircleDollarSign },
  { id: 'historico', label: 'Histórico do sistema', icon: History },
  { id: 'chat', label: 'Chat da equipe', icon: MessageCircle },
  { id: 'perfis', label: 'Perfis e acessos', icon: Users },
];
const permissionScreens = screens;
const DashboardCharts = React.lazy(() => import('./DashboardCharts.jsx'));
const money = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
const suggestedPriceLabel = (value) => value == null ? 'Indisponível' : money(value);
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
  packagingCost: '0', otherCost: '0', monthlyVolume: '100', productionHoursPerUnit: '0',
  margin: '30', rateioEnabled: true,
});
const readProductDraft = () => {
  const savedDraft = sessionStorage.getItem(productDraftStorageKey);
  return savedDraft ? { ...emptyProductDraft(), ...JSON.parse(savedDraft) } : emptyProductDraft();
};
const roundMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const uid = () => Math.random().toString(36).slice(2, 10);
const asNumber = (value) => Number.parseFloat(value) || 0;
const emptyClientDraft = () => ({
  cnpj: '', razao_social: '', nome_fantasia: '', logradouro: '', numero: '',
  complemento: '', bairro: '', municipio: '', uf: '', cep: '', email: '',
  telefone: '', particularidades: '',
});
const emptyQuoteLine = () => ({
  productId: '', productName: '', description: '', quantity: '1', margin: '30',
  unitPrice: '', priceSource: 'suggested',
});
const quoteLineItems = (quote) => Array.isArray(quote?.items) && quote.items.length
  ? quote.items
  : quote?.productId || quote?.productName
    ? [{
      productId: quote.productId || '',
      productName: quote.productName || '',
      description: quote.description || '',
      quantity: quote.quantity || 0,
      unitCost: quote.unitCost || 0,
      listUnitPrice: quote.listUnitPrice ?? quote.unitPrice ?? 0,
      unitPrice: quote.unitPrice || 0,
      margin: quote.margin || 0,
      discountPercent: quote.discountPercent || 0,
      discountAmount: quote.discountAmount || 0,
      subtotal: quote.subtotal,
      total: quote.total,
    }]
    : [];
const quoteDisplayLineItems = (quote) => {
  const additionalCosts = [];
  const displacement = Number(quote?.displacement) || 0;
  const installationCost = Number(quote?.installationCost) || 0;
  if (quote?.includeDisplacement || displacement > 0) {
    additionalCosts.push({
      category: 'DESLOCAMENTO',
      productName: 'DESLOCAMENTO',
      description: 'Custo do deslocamento',
      isAdditionalCost: true,
      quantity: 1,
      listUnitPrice: displacement,
      unitPrice: displacement,
      subtotal: displacement,
      total: displacement,
      discountPercent: 0,
      discountAmount: 0,
    });
  }
  if (quote?.includeInstallation || installationCost > 0) {
    additionalCosts.push({
      category: 'INSTALAÇÃO',
      productName: 'INSTALAÇÃO',
      description: 'Custo da instalação',
      isAdditionalCost: true,
      quantity: 1,
      listUnitPrice: installationCost,
      unitPrice: installationCost,
      subtotal: installationCost,
      total: installationCost,
      discountPercent: 0,
      discountAmount: 0,
    });
  }
  return [...quoteLineItems(quote), ...additionalCosts];
};
const normalizeProductName = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('pt-BR')
  .replace(/[^a-z0-9]/g, '');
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
  const status = quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled' ? 'Cancelado excepcionalmente'
    : quote.outOfTermCancelled ? 'Cancelado fora do prazo'
      : quote.status === 'effective' ? 'Venda registrada'
        : quote.status === 'approved' ? 'Aprovado'
          : quote.status === 'rejected' ? 'Recusado' : 'Pendente de aprovação';
  return <article className="quote-preview-document">
    {pending && <div className="quote-preview-watermark" aria-hidden="true">Pendente de aprovação</div>}
    <div className="quote-preview-content">
      <header className="quote-preview-header"><strong>ATRATIVA</strong><span>ORÇAMENTO</span></header>
      <section className="quote-preview-customer">
        <span>Cliente</span><strong>{quote.customer || '—'}</strong>
        {quote.customerTradeName && <small>Nome fantasia: {quote.customerTradeName}</small>}
        {quote.customerDocument && <small>CPF/CNPJ: {quote.customerDocument}</small>}
        {(quote.customerStreet || quote.customerCity || quote.customerPostalCode) && <small>
          {[quote.customerStreet, quote.customerNumber, quote.customerComplement, quote.customerNeighborhood, quote.customerCity, quote.customerState, quote.customerPostalCode]
            .filter(Boolean).join(', ')}
        </small>}
        {quote.customerEmail && <small>E-mail: {quote.customerEmail}</small>}
        {quote.customerPhone && <small>Telefone: {quote.customerPhone}</small>}
      </section>
      <div className="quote-preview-details">
        <div><span>Data do orçamento</span><strong>{dateLabel(quote.createdAt)}</strong></div>
        <div><span>Válido até</span><strong>{dateOnlyLabel(quote.validUntil)}</strong></div>
        <div><span>Forma de pagamento</span><strong>{quote.paymentMethod || 'A combinar'}</strong></div>
        <div><span>Condição de pagamento</span><strong>{quote.paymentTerms || 'A combinar'}</strong></div>
        {quote.sourceDocumentNumber && <div><span>Documento importado</span><strong>{quote.sourceDocumentNumber}{quote.sourceDocumentDate ? ` · ${quote.sourceDocumentDate}` : ''}</strong></div>}
      </div>
      <div className="quote-preview-items">
        <div className="quote-preview-item quote-preview-item-heading"><span>Produto</span><span>Qtd.</span><span>Preço unit.</span><span>Desconto</span><span>Total</span></div>
        {quoteDisplayLineItems(quote).map((item, index) => {
          const itemTotal = item.total ?? roundMoney(Number(item.quantity) * Number(item.unitPrice));
          const itemDiscount = item.isAdditionalCost ? '—'
            : `${Number(item.discountPercent ?? quote.discountPercent) || 0}% · ${money(item.discountAmount || 0)}`;
          return <div className="quote-preview-item" key={`${item.productId || item.productName}-${index}`}>
            <div><strong>{item.productName || '—'}</strong>{item.description && <small>{item.description}</small>}</div>
            <span>{item.quantity || 0}</span><span>{money(item.unitPrice)}</span><span>{itemDiscount}</span><strong>{money(itemTotal)}</strong>
          </div>;
        })}
      </div>
      <div className="quote-preview-total"><span>Total do orçamento</span><strong>{money(quote.total)}</strong></div>
      <div className="quote-preview-status"><span>Status</span><strong>{status}</strong>{Number(quote.revisionNumber) > 1 && <small>Revisão {quote.revisionNumber}</small>}</div>
    </div>
  </article>;
}

async function exportQuotePdf(quote, onRun, sourceScreen = 'orcamentos') {
  await onRun(async () => {
    if (quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled') {
      throw new Error('Orçamentos cancelados excepcionalmente não podem ser exportados.');
    }
    const { jsPDF } = await import('jspdf');
    const quoteNumber = Number(quote.quoteNumber) || await assignQuoteNumber(quote.id);
    const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 12;
    const contentWidth = pageWidth - margin * 2;
    const bottomMargin = 12;
    const columns = [
      { label: 'Qt.', width: 10, align: 'center' },
      { label: 'Produto/Serviço', width: 80, align: 'left' },
      { label: 'Valor Unit.', width: 26, align: 'right' },
      { label: '% IPI', width: 16, align: 'right' },
      { label: 'Valor IPI', width: 24, align: 'right' },
      { label: 'Subtotal', width: 30, align: 'right' },
    ];
    const formatDecimal = (value) => new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(value) || 0);
    const productLineItems = quoteLineItems(quote);
    const lineItems = quoteDisplayLineItems(quote).map((item) => {
      const quantity = Number(item.quantity) || 0;
      const listUnitPrice = Number(item.listUnitPrice ?? item.unitPrice) || 0;
      const subtotal = Number(item.subtotal ?? quantity * listUnitPrice);
      return {
        item,
        quantity,
        listUnitPrice,
        subtotal,
        ipiPercent: Number(item.ipiPercent) || 0,
        ipiAmount: Number(item.ipiAmount ?? item.ipiValue) || 0,
      };
    });
    const subtotal = Number(quote.subtotal ?? productLineItems.reduce(
      (sum, item) => sum + Number(item.subtotal ?? Number(item.quantity) * Number(item.listUnitPrice ?? item.unitPrice)),
      0,
    ));
    const totalIpi = lineItems.reduce((sum, item) => sum + item.ipiAmount, 0);
    const displacement = Number(quote.displacement) || 0;
    const installationCost = Number(quote.installationCost) || 0;
    const discountAmount = Number(quote.discountAmount ?? subtotal - Number(quote.total ?? subtotal));
    const total = Number(quote.total ?? subtotal - discountAmount + totalIpi + displacement + installationCost);
    const validityDays = Number(quote.validityDays) || 30;
    const logoResponse = await fetch(`${import.meta.env.BASE_URL}atrativa-logo.jpeg`);
    if (!logoResponse.ok) throw new Error('Não foi possível carregar o logotipo da empresa para o orçamento.');
    const logoBlob = await logoResponse.blob();
    const logoData = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') resolve(reader.result);
        else reject(new Error('Não foi possível preparar o logotipo para o orçamento.'));
      };
      reader.onerror = () => reject(reader.error || new Error('Não foi possível ler o logotipo da empresa.'));
      reader.readAsDataURL(logoBlob);
    });
    let y = 10;

    pdf.setProperties({ title: `Orçamento ${quoteNumber} - ${quote.customer}`, author: 'Atrativa' });
    pdf.setDrawColor(45, 45, 45);
    pdf.setLineWidth(0.25);
    pdf.line(margin, y, pageWidth - margin, y);
    pdf.addImage(logoData, 'JPEG', margin, y + 3, 27, 27);
    const companyX = margin + 32;
    const companyWidth = contentWidth - 32 - 48;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(25, 25, 25);
    pdf.text('ATRATIVA COMUNICACAO VISUAL LTDA', companyX, y + 8);
    pdf.text('(47) 3375-0461', companyX + companyWidth, y + 8, { align: 'right' });
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.8);
    pdf.text('RODOVIA BR 280 LUIZ HENRIQUE DA SILVEIRA, 417 - CENTRO - CORUPA/SC - CEP: 89390-170', companyX, y + 14);
    pdf.text('CNPJ: 19.882.445/0001-70     INSCRIÇÃO ESTADUAL: 257301810', companyX, y + 20);
    const quoteBoxX = pageWidth - margin - 44;
    const quoteBoxY = y + 2;
    pdf.setDrawColor(50, 50, 50);
    pdf.rect(quoteBoxX, quoteBoxY, 44, 29);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.text('ORÇAMENTO', quoteBoxX + 22, quoteBoxY + 7, { align: 'center' });
    pdf.setFontSize(11);
    pdf.text(String(quoteNumber), quoteBoxX + 22, quoteBoxY + 16, { align: 'center' });
    pdf.setFontSize(6);
    pdf.text(dateLabel(quote.createdAt), quoteBoxX + 22, quoteBoxY + 24, { align: 'center' });
    y = 43;
    pdf.setDrawColor(45, 45, 45);
    pdf.line(margin, y, pageWidth - margin, y);
    y += 5;

    const clientBoxY = y;
    const clientDocument = String(quote.customerDocument || '').trim() || '—';
    const customerAddress = `Logradouro: ${quote.customerStreet || '—'}, Nº ${quote.customerNumber || '—'}${quote.customerComplement ? `, Complemento: ${quote.customerComplement}` : ''}, Bairro: ${quote.customerNeighborhood || '—'}`;
    const customerAddressLines = pdf.splitTextToSize(customerAddress, contentWidth - 6);
    const customerCity = `Cidade: ${quote.customerCity || '—'}   UF: ${quote.customerState || '—'}`;
    const customerPostalCode = `CEP: ${quote.customerPostalCode || '—'}`;
    const addressValueY = clientBoxY + 20;
    const cityLabelY = addressValueY + customerAddressLines.length * 3.2 + 4;
    const contactLabelY = cityLabelY + 9;
    const clientBoxHeight = contactLabelY + 8 - clientBoxY;
    pdf.setDrawColor(45, 45, 45);
    pdf.rect(margin, clientBoxY, contentWidth, clientBoxHeight);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(5.5);
    pdf.setTextColor(35, 35, 35);
    pdf.text('RAZÃO SOCIAL / NOME DO CLIENTE', margin + 3, clientBoxY + 5);
    pdf.text('CNPJ / CPF', margin + 124, clientBoxY + 5);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.5);
    pdf.text(String(quote.customer || '—'), margin + 3, clientBoxY + 10);
    pdf.text(clientDocument, margin + 124, clientBoxY + 10);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(5.5);
    pdf.text('ENDEREÇO', margin + 3, clientBoxY + 16);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.2);
    pdf.text(customerAddressLines, margin + 3, addressValueY);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(5.5);
    pdf.text('CIDADE / UF', margin + 3, cityLabelY);
    pdf.text('CEP', margin + 124, cityLabelY);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.2);
    pdf.text(customerCity, margin + 3, cityLabelY + 5);
    pdf.text(customerPostalCode.replace('CEP: ', ''), margin + 124, cityLabelY + 5);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(5.5);
    pdf.text('E-MAIL', margin + 3, contactLabelY);
    pdf.text('TELEFONE', margin + 124, contactLabelY);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.2);
    pdf.text(pdf.splitTextToSize(String(quote.customerEmail || '—'), 115).slice(0, 1), margin + 3, contactLabelY + 5);
    pdf.text(String(quote.customerPhone || '—'), margin + 124, contactLabelY + 5);
    y = clientBoxY + clientBoxHeight + 5;

    const drawTableHeader = () => {
      let x = margin;
      pdf.setDrawColor(55, 55, 55);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.2);
      pdf.setTextColor(25, 25, 25);
      columns.forEach((column) => {
        pdf.setFillColor(239, 240, 242);
        pdf.rect(x, y, column.width, 7, 'FD');
        const textX = column.align === 'right' ? x + column.width - 2
          : column.align === 'center' ? x + column.width / 2 : x + 2;
        pdf.text(column.label, textX, y + 4.7, { align: column.align });
        x += column.width;
      });
      y += 7;
    };
    drawTableHeader();

    lineItems.forEach(({ item, quantity, listUnitPrice, subtotal: itemSubtotal, ipiPercent, ipiAmount }) => {
      const productNameLines = pdf.splitTextToSize(String(item.category || item.productName || '—'), columns[1].width - 4);
      const descriptionLines = item.description
        ? pdf.splitTextToSize(String(item.description), columns[1].width - 4)
        : [];
      const rowHeight = Math.max(9, productNameLines.length * 3.2 + descriptionLines.length * 2.8 + 4);
      const reservedHeight = 45 + 22;
      if (y + rowHeight > pageHeight - bottomMargin - reservedHeight) {
        pdf.addPage();
        y = margin;
        drawTableHeader();
      }
      let x = margin;
      columns.forEach((column) => {
        pdf.setDrawColor(55, 55, 55);
        pdf.rect(x, y, column.width, rowHeight);
        x += column.width;
      });
      x = margin;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6);
      pdf.setTextColor(25, 25, 25);
      pdf.text(String(quantity), x + columns[0].width / 2, y + rowHeight / 2 + 1, { align: 'center' });
      x += columns[0].width;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.4);
      productNameLines.forEach((line, index) => pdf.text(line, x + 2, y + 3.3 + index * 3.2));
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(5.4);
      pdf.setTextColor(75, 75, 75);
      descriptionLines.forEach((line, index) => pdf.text(line, x + 2, y + 3.3 + productNameLines.length * 3.2 + index * 2.8));
      x += columns[1].width;
      const numericValues = [
        { value: formatDecimal(listUnitPrice), column: columns[2] },
        { value: formatDecimal(ipiPercent), column: columns[3] },
        { value: formatDecimal(ipiAmount), column: columns[4] },
        { value: formatDecimal(itemSubtotal), column: columns[5] },
      ];
      numericValues.forEach(({ value, column }) => {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(6);
        pdf.setTextColor(25, 25, 25);
        pdf.text(value, x + column.width - 2, y + rowHeight / 2 + 1, { align: 'right' });
        x += column.width;
      });
      y += rowHeight;
    });

    const summaryHeight = 45;
    let summaryY = y + 4;
    if (summaryY + summaryHeight > pageHeight - bottomMargin - 18) {
      pdf.addPage();
      summaryY = margin;
    }
    const totalsWidth = 76;
    const notesGap = 4;
    const notesWidth = contentWidth - totalsWidth - notesGap;
    const totalsX = margin + notesWidth + notesGap;
    pdf.setDrawColor(45, 45, 45);
    pdf.rect(margin, summaryY, notesWidth, summaryHeight);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.5);
    pdf.setTextColor(25, 25, 25);
    pdf.text('Observação:', margin + 3, summaryY + 5);
    const observation = String(quote.observation || '').trim();
    if (observation) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(5.8);
      pdf.text(pdf.splitTextToSize(observation, notesWidth - 6).slice(0, 3), margin + 3, summaryY + 10);
    }
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.8);
    const payment = [quote.paymentMethod, quote.paymentTerms].filter(Boolean).join(' · ');
    if (payment) pdf.text(`Condições de pagamento: ${payment}`, margin + 3, summaryY + summaryHeight - 3);

    const totalRows = [
      ['Valor líquido', subtotal],
      ['Desconto', discountAmount],
      ['Total IPI', totalIpi],
      ['Deslocamento', displacement],
      ['Instalação', installationCost],
      ['Valor total', total],
    ];
    const totalRowHeight = summaryHeight / totalRows.length;
    totalRows.forEach(([label, amount], index) => {
      const rowY = summaryY + index * totalRowHeight;
      const isFinal = index === totalRows.length - 1;
      pdf.setFillColor(isFinal ? 232 : index % 2 ? 247 : 255, isFinal ? 234 : index % 2 ? 247 : 255, isFinal ? 237 : index % 2 ? 247 : 255);
      pdf.setDrawColor(45, 45, 45);
      pdf.rect(totalsX, rowY, totalsWidth, totalRowHeight, 'FD');
      pdf.setFont('helvetica', isFinal ? 'bold' : 'normal');
      pdf.setFontSize(isFinal ? 6.8 : 6);
      pdf.setTextColor(25, 25, 25);
      pdf.text(label, totalsX + 3, rowY + totalRowHeight / 2 + 1.1);
      pdf.text(formatDecimal(amount), totalsX + totalsWidth - 3, rowY + totalRowHeight / 2 + 1.1, { align: 'right' });
    });

    const footerLineY = pageHeight - bottomMargin - 6;
    pdf.setDrawColor(45, 45, 45);
    pdf.line(margin, footerLineY, pageWidth - margin, footerLineY);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text(`VALIDADE DA PROPOSTA: ${validityDays} DIAS`, margin, pageHeight - bottomMargin);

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
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [accessNotice, setAccessNotice] = useState('');
  const {
    modulos: usuarioModulos,
    carregando: modulosCarregando,
    erro: modulosErro,
  } = useModulosUsuario(user?.uid);
  const handleModuleAccessDenied = useCallback((message) => {
    setAccessNotice(message);
    if (window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
      setPathname('/');
    }
  }, []);

  useEffect(() => {
    sessionStorage.setItem('atrativa-active-screen', screen);
  }, [screen]);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [products, setProducts] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [materialMovements, setMaterialMovements] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [rateioParameters, setRateioParameters] = useState(DEFAULT_RATEIO_PARAMETERS);
  const [auditLogs, setAuditLogs] = useState([]);
  const [dreReports, setDreReports] = useState([]);
  const [dreSettings, setDreSettings] = useState([]);
  const [quotes, setQuotes] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [sales, setSales] = useState([]);
  const [movements, setMovements] = useState([]);
  const [stockReportMovements, setStockReportMovements] = useState([]);
  const [stockReportProducts, setStockReportProducts] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [unreadMessages, setUnreadMessages] = useState([]);
  const [onlineUserIds, setOnlineUserIds] = useState([]);
  const [error, setError] = useState('');
  const [presenceError, setPresenceError] = useState('');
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
    if (loading) return;
    if (pathname !== '/' && pathname !== '/precificacao') {
      window.history.replaceState(null, '', '/');
      setPathname('/');
    }
  }, [loading, pathname]);

  useEffect(() => {
    if (user?.uid) setAccessNotice('');
  }, [user?.uid]);

  useEffect(() => {
    if (!user || !profile?.active) return undefined;
    const refs = {
      products: collection(db, 'products'),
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
    const userId = user?.uid;
    if (!userId || !profile?.active) {
      setExpenses([]);
      setRateioParameters(DEFAULT_RATEIO_PARAMETERS);
      return undefined;
    }
    return subscribeRateioData(userId, ({ expenses: currentExpenses, parameters }) => {
      setExpenses(currentExpenses);
      setRateioParameters(parameters);
    }, (issue) => setError(userError(issue)));
  }, [user?.uid, profile?.active]);

  useEffect(() => {
    if (!user?.uid || !profile?.active) {
      setCustomers([]);
      return undefined;
    }
    let active = true;
    listClients(user.uid)
      .then((records) => {
        if (active) setCustomers(records);
      })
      .catch((issue) => {
        if (active) setError(userError(issue));
      });
    return () => { active = false; };
  }, [user?.uid, profile?.active]);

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
      setPresenceError('');
      return undefined;
    }

    let active = true;
    let channel;
    let retryTimer;
    let retryCount = 0;
    const updateOnlineUsers = (presenceChannel) => {
      const onlineIds = new Set();
      Object.values(presenceChannel.presenceState()).forEach((presences) => {
        presences.forEach((presence) => {
          if (typeof presence.userId === 'string') onlineIds.add(presence.userId);
        });
      });
      if (active) setOnlineUserIds(Array.from(onlineIds));
    };

    const retryPresence = (presenceChannel, issue, status) => {
      if (retryTimer) return;
      retryCount += 1;
      if (retryCount >= 3) {
        setPresenceError(userError(issue || new Error(`Não foi possível sincronizar a presença (${status}).`)));
      }
      const delay = Math.min(1000 * (2 ** (retryCount - 1)), 30000);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!active || channel !== presenceChannel) return;
        void realtimeSupabase.removeChannel(presenceChannel).then(() => {
          if (active && channel === presenceChannel) connectPresence();
        }).catch((removeError) => {
          if (active) retryPresence(presenceChannel, removeError, status);
        });
      }, delay);
    };

    const connectPresence = () => {
      if (!active) return;
      const presenceChannel = realtimeSupabase.channel('app-presence', {
        config: { presence: { key: user.uid } },
      });
      channel = presenceChannel;
      presenceChannel
        .on('presence', { event: 'sync' }, () => updateOnlineUsers(presenceChannel))
        .subscribe((status, issue) => {
          if (!active || channel !== presenceChannel) return;
          if (status === 'SUBSCRIBED') {
            retryCount = 0;
            setPresenceError('');
            if (retryTimer) {
              clearTimeout(retryTimer);
              retryTimer = null;
            }
            updateOnlineUsers(presenceChannel);
            presenceChannel.track({ userId: user.uid }).then((trackingStatus) => {
              if (active && trackingStatus !== 'ok') {
                retryPresence(presenceChannel, new Error(`Não foi possível registrar sua presença (${trackingStatus}).`), trackingStatus);
              }
            }).catch((trackingError) => {
              if (active) retryPresence(presenceChannel, trackingError, 'CHANNEL_ERROR');
            });
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            setOnlineUserIds([]);
            retryPresence(presenceChannel, issue, status);
          }
        });
    };

    connectPresence();

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      void realtimeSupabase.removeChannel(channel);
    };
  }, [user?.uid, profile?.active, profile?.role, profile?.permissions]);

  const allowed = useMemo(() => profile?.role === 'admin' ? screens.map((item) => item.id) : profile?.active ? profile.permissions || [] : [], [profile]);
  const visibleScreens = screens.filter((item) => allowed.includes(item.permission || item.id));
  useEffect(() => {
    if (visibleScreens.length && !visibleScreens.some((item) => item.id === screen)) setScreen(visibleScreens[0].id);
  }, [allowed, screen, visibleScreens]);
  const activeDreReportId = dreSettings.find((item) => item.id === 'active')?.reportId || '';
  const activeDreReport = dreReports.find((item) => item.id === activeDreReportId) || null;
  const rateio = useRateioIndireto({ expenses, activeDreReport, parameters: rateioParameters });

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
  const portalProps = {
    onDemoLogin: demoLogin,
    demoMode,
    formatError: userError,
    user,
    profile,
    modulos: usuarioModulos,
    modulosLoading: modulosCarregando,
    modulosError: modulosErro ? userError(modulosErro) : '',
    onLogout: logout,
    accessNotice,
    onClearAccessNotice: () => setAccessNotice(''),
  };
  if (pathname !== '/precificacao') return <HomePortal {...portalProps} />;
  const protectedModuleProps = {
    modulo: 'precificacao',
    user,
    profile,
    modulos: usuarioModulos,
    carregando: modulosCarregando,
    erro: modulosErro,
    onDenied: handleModuleAccessDenied,
  };
  if (!user || !profile?.active || modulosCarregando || modulosErro || !usuarioModulos.includes('precificacao')) {
    return <ProtectedModuleRoute {...protectedModuleProps} />;
  }

  const currentScreen = screens.find((item) => item.id === screen);
  async function run(action, onFailure, auditEvent) {
    setError('');
    let result;
    try { result = await action(); } catch (issue) {
      const message = userError(issue);
      setError(message);
      onFailure?.(message);
      return false;
    }
    if (auditEvent && result?.alreadyApproved !== true
      && result?.alreadyFinalized !== true && result?.alreadyCancelled !== true) {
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
  const sharedProps = {
    products, materials, materialMovements, expenses, quotes, customers, sales, movements, stockReportMovements,
    stockReportProducts, profiles, auditLogs, profile, user, onRun: run, dreReports, activeDreReport,
    onQuoteUpdated: (updatedQuote) => setQuotes((current) => current.map(
      (quote) => quote.id === updatedQuote.id ? { ...quote, ...updatedQuote } : quote,
    )),
    onCustomersChanged: setCustomers,
    onNavigate: setScreen,
    onIndirectExpenseSaved: (savedExpense) => setExpenses((current) => upsertIndirectExpense(current, savedExpense)),
    onIndirectExpenseDeleted: (expenseId) => setExpenses((current) => removeIndirectExpenseFromList(current, expenseId)),
    activeDreReportId, unreadMessages, onlineUserIds, rateio, rateioParameters,
    productCost: (product) => productCost(product, products, expenses, activeDreReport, materials, rateio),
  };
  return <ProtectedModuleRoute {...protectedModuleProps}><div className="app-shell">
    <aside className="sidebar">

      <div className="nav-caption">MENU PRINCIPAL</div>
      <nav>{visibleScreens.map(({ id, label, navLabel, icon: Icon }) => <button key={id} className={`nav-item ${id === 'cadastro-produto' ? 'composition-nav-item' : ''} ${screen === id ? 'selected' : ''}`} onClick={() => setScreen(id)}><Icon size={18} /><span>{navLabel || label}</span>{id === 'orcamentos' && quotes.filter((quote) => quote.status !== 'effective' && !quote.exceptionalCancelled && quote.status !== 'exceptionally_cancelled').length > 0 && <span className="nav-count">{quotes.filter((quote) => quote.status !== 'effective' && !quote.exceptionalCancelled && quote.status !== 'exceptionally_cancelled').length}</span>}{id === 'chat' && unreadMessages.length > 0 && <span className="chat-nav-unread-dot" role="img" aria-label="Mensagens não lidas" title="Mensagens não lidas" />}</button>)}</nav>
      <div className="sidebar-bottom"><div className="user-chip"><div className="avatar">{(profile.name || user.email || 'U').charAt(0).toUpperCase()}</div><div className="user-details"><strong>{profile.name || user.email}</strong><small>{profile.role === 'admin' ? 'Administrador' : profile.role === 'analyst' ? 'Analista' : 'Usuário autorizado'}</small></div><button className="icon-button logout" title="Sair" onClick={logout}><LogOut size={17} /></button></div></div>
    </aside>
    <main className="main-area"><header className={`topbar ${screen === 'cadastro-produto' ? 'composition-topbar' : ''}`}><div><p className="breadcrumb">Atrativa <span>/</span> {currentScreen?.label}</p><h1>{currentScreen?.label}</h1></div><div className="topbar-meta"><span className="live-dot" />{demoMode ? 'Demonstração local' : 'Dados sincronizados'}<ChevronDown size={15} /></div></header>
      {demoMode && <div className="demo-banner"><span>Modo demonstração · os dados ficam salvos somente neste navegador.</span><button className="text-button" onClick={() => { if (window.confirm('Restaurar os dados de exemplo? Isso substituirá os dados locais atuais.')) resetDemoData(); }}>Restaurar dados de exemplo</button></div>}
      {error && <div className="alert-error"><span>{error}</span><button onClick={() => setError('')} aria-label="Fechar"><X size={16} /></button></div>}
      {presenceError && <div className="alert-error"><span>{presenceError}</span><button onClick={() => setPresenceError('')} aria-label="Fechar"><X size={16} /></button></div>}
      <div className="page-content"><FinishedProductsCatalog {...sharedProps} screen={screen} onScreenChange={setScreen} />
        {screen === 'painel' && <Dashboard {...sharedProps} />}
        {screen === 'produtos' && <ProductsPage {...sharedProps} hideProductCatalog />}
        {screen === 'estoque' && <StockPage {...sharedProps} />}
        {screen === 'clientes' && <ClientsPage {...sharedProps} />}
        {screen === 'orcamentos' && <QuotesPage {...sharedProps} />}
        {screen === 'vendas' && <SalesPage {...sharedProps} />}
        {screen === 'faturamento' && <BillingPage {...sharedProps} />}
        {screen === 'despesas' && <RateioExpensesPage {...sharedProps} />}
        {screen === 'historico' && <HistoryPage {...sharedProps} />}
        {screen === 'chat' && <ChatPage {...sharedProps} />}
        {screen === 'perfis' && <ProfilesPage {...sharedProps} />}
      </div>
    </main>
  </div></ProtectedModuleRoute>;
}

function Dashboard({ products, materials = [], quotes, sales, rateio }) {
  const [period, setPeriod] = useState('month');
  const [salesFilter, setSalesFilter] = useState('all');
  const productBaseCost = useCallback((product) => directCost(product, materials), [materials]);
  const analytics = useMemo(() => buildDashboardAnalytics({
    sales,
    quotes,
    products,
    rateio,
    period,
    productBaseCost,
  }), [sales, quotes, products, rateio, period, productBaseCost]);
  const stockValue = products.reduce((sum, product) => sum
    + (Number(product.stock) || 0) * productCost(product, products, [], null, materials, rateio), 0)
    + materials.reduce((sum, material) => sum
      + (Number(material.stock) || 0) * (Number(material.unitCost) || 0), 0);
  const stockUnits = products.reduce((sum, product) => sum + (Number(product.stock) || 0), 0)
    + materials.reduce((sum, material) => sum + (Number(material.stock) || 0), 0);
  const filteredSales = analytics.periodSales
    .slice()
    .sort((left, right) => right.date - left.date);
  const belowCostSales = filteredSales.filter((sale) => sale.contribution < 0);
  const healthySales = filteredSales.filter((sale) => sale.healthy && sale.contribution >= 0);
  const visibleSales = (salesFilter === 'below-cost'
    ? belowCostSales
    : salesFilter === 'healthy' ? healthySales : filteredSales).slice(0, 8);
  const previousChange = analytics.revenueChangePercent;
  const marginWithinGoal = analytics.averageMarginPercent >= analytics.targetMarginPercent;
  const marginChangeLabel = previousChange == null
    ? analytics.current.revenue > 0 ? 'Novo período' : 'Sem vendas anteriores'
    : `${previousChange > 0 ? '+' : ''}${previousChange.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% vs. período anterior`;
  const maxProductProfit = Math.max(0, ...analytics.topProducts.map((item) => item.profit));
  const maxProductLoss = Math.max(0, ...analytics.topProducts.map((item) => Math.abs(Math.min(0, item.profit))));

  return <section className="dashboard-page">
    <div className="welcome-row dashboard-heading">
      <div><h2>Visão geral</h2><p className="muted">Saúde financeira, margem e desempenho da operação.</p></div>
      <label className="dashboard-period-select"><span>Período</span><select value={period} onChange={(event) => setPeriod(event.currentTarget.value)} aria-label="Filtrar indicadores por período">
        {dashboardPeriodOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
      </select></label>
    </div>

    <div className="dashboard-kpi-grid">
      <article className="dashboard-kpi-card">
        <div className="dashboard-kpi-heading"><span><span className="dashboard-kpi-icon blue"><CircleDollarSign size={19} /></span>Faturamento realizado</span>
          <span className={`dashboard-comparison ${previousChange == null ? 'neutral' : previousChange >= 0 ? 'positive' : 'negative'}`}>{previousChange != null && (previousChange >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />)}{marginChangeLabel}</span>
        </div>
        <strong className="dashboard-kpi-value">{money(analytics.current.revenue)}</strong>
        <div className="dashboard-kpi-foot"><span>Ticket médio</span><strong>{money(analytics.periodSales.length ? analytics.current.revenue / analytics.periodSales.length : 0)}</strong></div>
      </article>

      <article className="dashboard-kpi-card">
        <div className="dashboard-kpi-heading"><span><span className="dashboard-kpi-icon green"><TrendingUp size={19} /></span>Margem de contribuição média</span>
          <span className={`dashboard-goal-badge ${analytics.current.revenue ? marginWithinGoal ? 'healthy' : 'warning' : 'neutral'}`}>
            {analytics.current.revenue ? marginWithinGoal ? 'Dentro da meta' : 'Abaixo da meta' : 'Sem vendas'}
          </span>
        </div>
        <strong className="dashboard-kpi-value">{analytics.averageMarginPercent.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</strong>
        <div className="dashboard-kpi-foot"><span>{analytics.hasMarginTarget ? `Meta média ${analytics.targetMarginPercent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : 'Meta de equilíbrio 0%'}</span><strong>{money(analytics.current.contribution)}</strong></div>
      </article>

      <article className="dashboard-kpi-card">
        <div className="dashboard-kpi-heading"><span><span className="dashboard-kpi-icon violet"><Target size={19} /></span>Conversão de orçamentos</span></div>
        <strong className="dashboard-kpi-value">{analytics.conversionRate.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</strong>
        <div className="dashboard-kpi-foot"><span>{analytics.conversion.effective} convertidos · {analytics.conversion.open} em aberto</span><strong>{analytics.conversion.total} no período</strong></div>
      </article>

      <article className="dashboard-kpi-card">
        <div className="dashboard-kpi-heading"><span><span className="dashboard-kpi-icon amber"><Boxes size={19} /></span>Capital em estoque</span></div>
        <strong className="dashboard-kpi-value">{money(stockValue)}</strong>
        <div className="dashboard-kpi-foot"><span>Produtos e materiais</span><strong>{stockQuantityLabel(stockUnits)} un. disponíveis</strong></div>
      </article>
    </div>

    <React.Suspense fallback={<div className="dashboard-chart-loading">Carregando gráficos…</div>}>
      <DashboardCharts analytics={analytics} money={money} />
    </React.Suspense>

    <div className="dashboard-bottom-grid">
      <section className="panel dashboard-panel dashboard-ranking-panel">
        <header className="dashboard-panel-heading"><div><h3>Top 5 produtos por rentabilidade</h3><p className="muted">Ordenados pela contribuição financeira.</p></div></header>
        {analytics.topProducts.length
          ? <div className="dashboard-ranking-list">{analytics.topProducts.map((product) => {
            const width = product.profit >= 0
              ? maxProductProfit ? product.profit / maxProductProfit * 100 : 0
              : maxProductLoss ? Math.abs(product.profit) / maxProductLoss * 100 : 0;
            return <div className="dashboard-ranking-item" key={product.id}>
              <div className="dashboard-ranking-title"><strong title={product.name}>{product.name}</strong><span className={product.profit < 0 ? 'negative' : ''}>{money(product.profit)}</span></div>
              <div className="dashboard-progress-track"><span className={product.profit < 0 ? 'negative' : ''} style={{ width: `${width}%` }} /></div>
              <small>{product.marginPercent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% de margem</small>
            </div>;
          })}</div>
          : <div className="dashboard-chart-empty">Sem vendas no período selecionado.</div>}
      </section>

      <section className="panel dashboard-panel dashboard-recent-sales">
        <header className="dashboard-panel-heading dashboard-sales-heading"><div><h3>Vendas recentes & auditoria de margem</h3><p className="muted">Vendas efetivadas no período selecionado · até 8 registros.</p></div>
          <div className="dashboard-sales-tabs" role="group" aria-label="Filtrar vendas por margem">
            <button type="button" className={salesFilter === 'all' ? 'selected' : ''} onClick={() => setSalesFilter('all')}>Todas</button>
            <button type="button" className={salesFilter === 'healthy' ? 'selected' : ''} onClick={() => setSalesFilter('healthy')}>Margem Saudável</button>
            <button type="button" className={salesFilter === 'below-cost' ? 'selected below' : ''} onClick={() => setSalesFilter('below-cost')}>Abaixo do Custo <span>{belowCostSales.length}</span></button>
          </div>
        </header>
        {visibleSales.length
          ? <div className="table-wrap dashboard-sales-table"><table><thead><tr><th>Produto</th><th>Cliente</th><th>Data</th><th>Qtd.</th><th>Valor unitário</th><th>Total</th><th>Margem (%)</th><th>Auditoria</th></tr></thead><tbody>
            {visibleSales.map((sale) => <tr key={sale.id}>
              <td><strong>{sale.productName || '—'}</strong></td><td>{sale.customer || '—'}</td><td>{dateLabel(sale.date)}</td><td>{sale.quantity}</td><td>{money(sale.unitPrice)}</td><td><strong>{money(sale.revenue)}</strong></td>
              <td><span className={`dashboard-margin-tag ${sale.contribution < 0 ? 'loss' : sale.healthy ? 'healthy' : 'warning'}`}>{sale.marginPercent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span></td>
              <td>{sale.contribution < 0
                ? <span className="below-tag" title={sale.justification}>Abaixo do custo{sale.justification ? ` · ${sale.justification}` : ''}</span>
                : sale.healthy ? <span className="regular-tag">Margem saudável</span> : <span className="dashboard-audit-warning">Abaixo da meta</span>}</td>
            </tr>)}
          </tbody></table></div>
          : <div className="dashboard-chart-empty">{salesFilter === 'below-cost' ? 'Nenhuma venda abaixo do custo.' : salesFilter === 'healthy' ? 'Nenhuma venda com margem saudável.' : 'Nenhuma venda no período selecionado.'}</div>}
      </section>
    </div>
  </section>;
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

function ProductsPage({ products, materials = [], expenses, onRun, onIndirectExpenseSaved, onIndirectExpenseDeleted, activeDreReport, user, profile, rateio, hideProductCatalog = false }) {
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
    const details = { name: String(data.get('name')).trim(), sku: String(data.get('sku')).trim(), description: String(data.get('description')).trim(), purchaseCost: asNumber(data.get('purchaseCost')), laborCost: asNumber(data.get('laborCost')), packagingCost: asNumber(data.get('packagingCost')), otherCost: asNumber(data.get('otherCost')), monthlyVolume: Math.max(1, asNumber(data.get('monthlyVolume'))), productionHoursPerUnit: Math.max(0, asNumber(data.get('productionHoursPerUnit'))), rateioEnabled: data.get('rateioEnabled') === 'on', margin: Math.max(0, asNumber(data.get('margin'))) };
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
    const expense = {
      description: String(data.get('name')).trim(),
      category: String(data.get('category') || 'Administrativo'),
      amount: asNumber(data.get('amount')),
      includedInAllocation: data.get('includedInAllocation') === 'on',
    };
    await onRun(async () => {
      const savedExpense = await saveIndirectExpense(expense, user.uid, editingExpense?.id || '');
      onIndirectExpenseSaved(savedExpense);
      setExpenseModal(false);
      setEditingExpense(null);
      return savedExpense;
    }, undefined, { action: editingExpense ? 'update' : 'create', entity: 'expense', entityId: editingExpense?.id, sourceScreen: 'produtos', summary: `${editingExpense ? 'Atualizou' : 'Cadastrou'} a despesa "${expense.description}".` });
  }
  async function removeProduct(product) {
    if (Number(product.stock) > 0) { await onRun(async () => { throw new Error('Zere o estoque antes de excluir este produto.'); }); return; }
    if (!window.confirm(`Excluir ${product.name}?`)) return;
    await onRun(() => deleteDoc(doc(db, 'products', product.id)), undefined, { action: 'delete', entity: 'product', entityId: product.id, sourceScreen: 'produtos', summary: `Excluiu o produto "${product.name}".` });
  }
  async function toggleExpense(expense) {
    await onRun(async () => {
      const savedExpense = await saveIndirectExpense({ ...expense, includedInAllocation: !expense.includedInAllocation }, user.uid, expense.id);
      onIndirectExpenseSaved(savedExpense);
      return savedExpense;
    }, undefined, { action: 'allocation', entity: 'expense', entityId: expense.id, sourceScreen: 'produtos', summary: `${expense.includedInAllocation ? 'Removeu' : 'Incluiu'} "${expense.description}" do rateio.` });
  }
  async function removeExpense(expense) {
    if (!window.confirm(`Excluir a despesa "${expense.description}"?`)) return;
    await onRun(async () => {
      await deleteIndirectExpense(expense.id, user.uid);
      onIndirectExpenseDeleted(expense.id);
    }, undefined, { action: 'delete', entity: 'expense', entityId: expense.id, sourceScreen: 'produtos', summary: `Excluiu a despesa "${expense.description}".` });
  }
  const updatedProducts = products.map((product) => ({ ...product, unitCost: productCost(product, products, expenses, activeDreReport, materials, rateio) }));
  return <>{hideProductCatalog
    ? <div className="action-row"><div><h2>Custos operacionais e indiretos</h2><p className="muted">Despesas usadas no rateio dos custos dos produtos acabados.</p></div><button className="secondary-button" onClick={() => { setEditingExpense(null); setExpenseModal(true); }}><CircleDollarSign size={16} /> Despesas indiretas</button></div>
    : <div className="action-row"><div><h2>Produtos cadastrados</h2><p className="muted">Composição do custo unitário e despesas rateadas.</p></div><div className="button-group"><button className="secondary-button" onClick={() => { setEditingExpense(null); setExpenseModal(true); }}><CircleDollarSign size={16} /> Despesas indiretas</button><button className="primary-button" onClick={openNewProductModal}><Plus size={17} /> Novo produto</button></div></div>}
    {!hideProductCatalog && <><div className="cost-note"><BadgeDollarSign size={19} /><p><strong>Como funciona o rateio:</strong> despesas manuais e contas indiretas habilitadas do DRE são aplicadas conforme o método padrão da tela Despesas e DRE. No método por hora, o custo-hora é multiplicado pelas horas informadas por unidade; no método percentual, a taxa de despesas entra no divisor do preço sugerido. Contas diretas do DRE não são somadas aos custos dos produtos.</p></div>
    <section className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>Produto</th><th>Estoque</th><th>Composição direta</th><th>{rateio.metodo_rateio_padrao === 'percentage' ? 'Taxa / venda' : 'Rateio / un.'}</th><th>Custo unitário</th><th>Preço sugerido</th><th></th></tr></thead><tbody>
      {updatedProducts.map((item) => { const share = Number(item.unitCost) - directCost(item, materials); return <tr key={item.id}><td><strong>{item.name}</strong><small className="table-sub">{item.sku || 'Sem código'}</small></td><td>{item.stock} un.</td><td>{money(directCost(item, materials))}</td><td>{!item.rateioEnabled ? '—' : rateio.metodo_rateio_padrao === 'percentage' ? `${rateio.percentual_despesa_fixa.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%` : money(share)}</td><td><strong>{money(item.unitCost)}</strong></td><td><span className="price-pill">{suggestedPriceLabel(suggestedSellingPrice(item.unitCost, item.margin, rateio))}</span></td><td><div className="button-group"><button className="icon-button" title="Editar produto" aria-label={`Editar ${item.name}`} onClick={() => { setEditingProduct(item); setModal(true); }}><Pencil size={15} /></button><button className="text-button danger-text" onClick={() => removeProduct(item)}>Excluir</button></div></td></tr>; })}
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
      <div className="field-grid"><Field label="Volume mensal estimado (un.)"><input name="monthlyVolume" type="number" min="1" step="1" defaultValue={editingProduct ? editingProduct.monthlyVolume ?? 100 : newProductDraft.monthlyVolume} required /></Field><Field label="Horas de produção por unidade"><input name="productionHoursPerUnit" type="number" min="0" step="0.01" defaultValue={editingProduct ? editingProduct.productionHoursPerUnit ?? 0 : newProductDraft.productionHoursPerUnit} /></Field><Field label="Margem desejada (%)"><input name="margin" type="number" min="0" step="0.1" defaultValue={editingProduct ? editingProduct.margin ?? 30 : newProductDraft.margin} /></Field></div>
      <label className="check-label"><input name="rateioEnabled" type="checkbox" defaultChecked={editingProduct ? editingProduct.rateioEnabled : newProductDraft.rateioEnabled} /> Incluir despesas rateadas no custo</label><div className="modal-actions"><button type="button" className="secondary-button" onClick={closeProductModal}>Cancelar</button><button className="primary-button"><Plus size={16} /> {editingProduct ? 'Salvar alterações' : 'Salvar produto'}</button></div>
    </form></Modal>}
    {expenseModal && <Modal title={editingExpense ? 'Editar despesa indireta' : 'Adicionar despesa indireta'} onClose={() => { setExpenseModal(false); setEditingExpense(null); }}><form className="modal-form" onSubmit={saveExpense}><p className="muted">Informe o valor mensal. Você poderá habilitar ou desabilitar o rateio na lista.</p><Field label="Descrição da despesa"><input name="name" placeholder="Ex.: aluguel, energia, contabilidade" required defaultValue={editingExpense?.description || editingExpense?.name || ''} /></Field><Field label="Categoria"><select name="category" defaultValue={editingExpense?.category || 'Administrativo'}>{['Estrutura/Aluguel', 'Folha/Pró-labore', 'Utilidades', 'Manutenção/Consumo', 'Administrativo'].map((category) => <option value={category} key={category}>{category}</option>)}</select></Field><Field label="Valor mensal (R$)"><input name="amount" type="number" min="0.01" step="0.01" required defaultValue={editingExpense?.amount ?? ''} /></Field><label className="check-label"><input name="includedInAllocation" type="checkbox" defaultChecked={editingExpense ? editingExpense.includedInAllocation : true} /> Incluir no rateio de custos</label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => { setExpenseModal(false); setEditingExpense(null); }}>Cancelar</button><button className="primary-button"><Plus size={16} /> {editingExpense ? 'Salvar alterações' : 'Salvar despesa'}</button></div></form></Modal>}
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

function productCost(product, products, expenses, dreReport, materials = [], rateio = {}) {
  const baseCost = directCost(product, materials);
  return calculateProductUnitCost(product, baseCost, rateio);
}

const STOCK_IMPORT_CHUNK_SIZE = 200;
const STOCK_REPORT_PRODUCT_CHUNK_SIZE = 200;
const STOCK_REPORT_MOVEMENT_CHUNK_SIZE = 400;

function StockPage({ products, materials = [], materialMovements = [], expenses, movements, stockReportMovements, stockReportProducts, onRun, user, profile, activeDreReport, rateio }) {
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
      const stockTotalCost = stockQty * productCost(product, products, expenses, activeDreReport, materials, rateio);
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
      productionHoursPerUnit: Math.max(0, asNumber(data.get('productionHoursPerUnit'))),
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
      productionHoursPerUnit: Math.max(0, asNumber(data.get('productionHoursPerUnit'))),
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
        <div className="field-grid"><Field label="Volume mensal estimado (un.)"><input name="monthlyVolume" type="number" min="1" step="1" required defaultValue={stockProductDetail.monthlyVolume ?? 100} /></Field><Field label="Horas de produção por unidade"><input name="productionHoursPerUnit" type="number" min="0" step="0.01" defaultValue={stockProductDetail.productionHoursPerUnit ?? 0} /></Field><Field label="Margem desejada (%)"><input name="margin" type="number" min="0" step="0.1" defaultValue={stockProductDetail.margin ?? 30} /></Field></div>
        <label className="check-label"><input name="rateioEnabled" type="checkbox" defaultChecked={Boolean(stockProductDetail.rateioEnabled)} /> Incluir despesas rateadas no custo</label>
        <div className="field-grid stock-product-readonly">
          <Field label="Estoque atual (un.)"><input value={stockQuantityLabel(stockProductDetail.stock)} readOnly /></Field>
          <Field label="Custo unitário atual"><input value={money(productCost(stockProductDetail, products, expenses, activeDreReport, materials, rateio))} readOnly /></Field>
          <Field label="Preço sugerido atual"><input value={suggestedPriceLabel(suggestedSellingPrice(productCost(stockProductDetail, products, expenses, activeDreReport, materials, rateio), stockProductDetail.margin, rateio))} readOnly /></Field>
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
          <Field label="Horas de produção por unidade"><input name="productionHoursPerUnit" type="number" min="0" step="0.01" defaultValue="0" /></Field>
          <Field label="Margem desejada (%)"><input name="margin" type="number" min="0" step="0.1" defaultValue="30" /></Field>
        </div>
        <label className="check-label"><input name="rateioEnabled" type="checkbox" defaultChecked /> Incluir despesas rateadas no custo</label>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setManualProductModal(false)}>Cancelar</button><button type="submit" className="primary-button">Salvar produto</button></div>
      </form>
    </Modal>}
    {modal && <Modal title="Movimentar estoque" onClose={() => setModal(false)}><form className="modal-form" onSubmit={adjustStock}><Field label="Produto"><select name="productId" required defaultValue=""><option value="" disabled>Selecione um produto</option>{stockAdjustmentProducts.map((item) => <option value={item.id} key={item.id}>{item.name}{item.sku ? ` · ${item.sku}` : ''} · saldo ${item.stock}</option>)}</select></Field><div className="field-grid"><Field label="Tipo de movimento"><select name="type"><option value="in">Entrada</option><option value="out">Saída</option></select></Field><Field label="Quantidade"><input name="quantity" type="number" min="1" step="1" required /></Field></div><Field label="Motivo"><input name="reason" placeholder="Ex.: compra, ajuste, perda" required /></Field><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModal(false)}>Cancelar</button><button className="primary-button">Registrar movimento</button></div></form></Modal>}
  </>;
}

function ClientsPage({ customers = [], user, onRun, onCustomersChanged }) {
  const [draft, setDraft] = useState(emptyClientDraft);
  const [editingId, setEditingId] = useState('');
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const fileInput = useRef(null);

  const visibleCustomers = customers.filter((customer) => (
    `${customer.razao_social} ${customer.nome_fantasia} ${customer.cnpj}`
      .toLocaleLowerCase('pt-BR')
      .includes(search.trim().toLocaleLowerCase('pt-BR'))
  ));

  function updateDraftField(field, value) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function resetForm() {
    setDraft(emptyClientDraft());
    setEditingId('');
    setImportError('');
  }

  async function importCnpjCard(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportError('');
    try {
      const imported = await parseCnpjCardPdf(file);
      setDraft((current) => ({ ...current, ...imported }));
    } catch (issue) {
      setImportError(userError(issue));
    } finally {
      setImporting(false);
      input.value = '';
    }
  }

  async function submitClient(event) {
    event.preventDefault();
    const payload = {
      ...draft,
      cnpj: draft.cnpj.trim(),
      razao_social: draft.razao_social.trim(),
      uf: draft.uf.trim().toUpperCase(),
    };
    const isEditing = Boolean(editingId);
    const succeeded = await onRun(async () => {
      const saved = await saveClient(payload, user.uid, editingId);
      onCustomersChanged((current) => [...current.filter((item) => item.id !== saved.id), saved]
        .sort((left, right) => left.razao_social.localeCompare(right.razao_social, 'pt-BR')));
      return saved;
    }, null, {
      action: isEditing ? 'update' : 'create',
      entity: 'cliente',
      entityId: editingId,
      sourceScreen: 'clientes',
      summary: `${isEditing ? 'Atualizou' : 'Cadastrou'} o cliente ${payload.razao_social}.`,
    });
    if (succeeded) resetForm();
  }

  function editClient(customer) {
    setDraft(Object.fromEntries(Object.keys(emptyClientDraft()).map((key) => [key, customer[key] || ''])));
    setEditingId(customer.id);
    setImportError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function removeClient(customer) {
    if (!window.confirm(`Excluir o cadastro de ${customer.razao_social}?`)) return;
    const succeeded = await onRun(async () => {
      await deleteClient(customer.id, user.uid);
      onCustomersChanged((current) => current.filter((item) => item.id !== customer.id));
    }, null, {
      action: 'delete',
      entity: 'cliente',
      entityId: customer.id,
      sourceScreen: 'clientes',
      summary: `Excluiu o cliente ${customer.razao_social}.`,
    });
    if (succeeded && editingId === customer.id) resetForm();
  }

  return <>
    <div className="welcome-row">
      <div><h2>Cadastro de Clientes</h2><p className="muted">Gerencie os dados comerciais usados nos orçamentos.</p></div>
    </div>
    <div className="clients-layout">
      <section className="panel clients-form-panel">
        <div className="panel-heading">
          <div><h2>{editingId ? 'Editar cliente' : 'Novo cliente'}</h2><p className="muted">Os dados ficam vinculados ao seu usuário.</p></div>
          <button type="button" className="secondary-button" onClick={() => fileInput.current?.click()} disabled={importing}>
            <Upload size={15} /> {importing ? 'Lendo PDF…' : 'Importar Cartão CNPJ (PDF)'}
          </button>
          <input ref={fileInput} type="file" accept="application/pdf,.pdf" onChange={importCnpjCard} hidden />
        </div>
        <form className="modal-form clients-form" onSubmit={submitClient}>
          {importError && <p className="error-text" role="alert">{importError}</p>}
          <Field label="CNPJ"><input name="cnpj" value={draft.cnpj} onChange={(event) => updateDraftField('cnpj', event.currentTarget.value)} maxLength={18} required placeholder="00.000.000/0000-00" /></Field>
          <Field label="Razão Social"><input name="razao_social" value={draft.razao_social} onChange={(event) => updateDraftField('razao_social', event.currentTarget.value)} maxLength={180} required /></Field>
          <Field label="Nome Fantasia"><input name="nome_fantasia" value={draft.nome_fantasia} onChange={(event) => updateDraftField('nome_fantasia', event.currentTarget.value)} maxLength={180} /></Field>
          <div className="field-grid">
            <Field label="Logradouro"><input name="logradouro" value={draft.logradouro} onChange={(event) => updateDraftField('logradouro', event.currentTarget.value)} maxLength={180} /></Field>
            <Field label="Número"><input name="numero" value={draft.numero} onChange={(event) => updateDraftField('numero', event.currentTarget.value)} maxLength={30} /></Field>
          </div>
          <Field label="Complemento"><input name="complemento" value={draft.complemento} onChange={(event) => updateDraftField('complemento', event.currentTarget.value)} maxLength={120} /></Field>
          <div className="field-grid">
            <Field label="Bairro"><input name="bairro" value={draft.bairro} onChange={(event) => updateDraftField('bairro', event.currentTarget.value)} maxLength={120} /></Field>
            <Field label="Município"><input name="municipio" value={draft.municipio} onChange={(event) => updateDraftField('municipio', event.currentTarget.value)} maxLength={120} /></Field>
          </div>
          <div className="field-grid">
            <Field label="UF"><input name="uf" value={draft.uf} onChange={(event) => updateDraftField('uf', event.currentTarget.value.toUpperCase())} maxLength={2} /></Field>
            <Field label="CEP"><input name="cep" value={draft.cep} onChange={(event) => updateDraftField('cep', event.currentTarget.value)} maxLength={9} placeholder="00000-000" /></Field>
          </div>
          <div className="field-grid">
            <Field label="E-mail"><input name="email" type="email" value={draft.email} onChange={(event) => updateDraftField('email', event.currentTarget.value)} maxLength={254} /></Field>
            <Field label="Telefone"><input name="telefone" type="tel" value={draft.telefone} onChange={(event) => updateDraftField('telefone', event.currentTarget.value)} maxLength={32} /></Field>
          </div>
          <Field label="Particularidades do Cliente"><textarea name="particularidades" rows="4" value={draft.particularidades} onChange={(event) => updateDraftField('particularidades', event.currentTarget.value)} maxLength={4000} placeholder="Observações comerciais ou técnicas para a equipe" /></Field>
          <div className="modal-actions">
            {editingId && <button type="button" className="secondary-button" onClick={resetForm}>Cancelar edição</button>}
            <button type="submit" className="primary-button"><Check size={15} /> {editingId ? 'Salvar alterações' : 'Salvar cliente'}</button>
          </div>
        </form>
      </section>
      <section className="panel table-panel clients-list-panel">
        <div className="panel-heading">
          <div><h2>Clientes cadastrados</h2><p className="muted">{customers.length} {customers.length === 1 ? 'cliente' : 'clientes'}</p></div>
          <Field label="Buscar"><input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="Razão social, fantasia ou CNPJ" /></Field>
        </div>
        {visibleCustomers.length ? <div className="table-wrap">
          <table>
            <thead><tr><th>Razão social / fantasia</th><th>CNPJ</th><th>Município / UF</th><th>Telefone / e-mail</th><th>Ações</th></tr></thead>
            <tbody>{visibleCustomers.map((customer) => <tr key={customer.id}>
              <td><strong>{customer.razao_social}</strong>{customer.nome_fantasia && <small className="table-sub">{customer.nome_fantasia}</small>}</td>
              <td>{customer.cnpj}</td>
              <td>{[customer.municipio, customer.uf].filter(Boolean).join(' / ') || '—'}</td>
              <td>{customer.telefone || '—'}{customer.email && <small className="table-sub">{customer.email}</small>}</td>
              <td><div className="client-row-actions">
                <button type="button" className="text-button" onClick={() => editClient(customer)} aria-label={`Editar ${customer.razao_social}`}><Pencil size={14} /> Editar</button>
                <button type="button" className="text-button danger-text" onClick={() => removeClient(customer)} aria-label={`Excluir ${customer.razao_social}`}><Trash2 size={14} /> Excluir</button>
              </div></td>
            </tr>)}</tbody>
          </table>
        </div> : <div className="empty-state"><Building2 size={24} /><span>{customers.length ? 'Nenhum cliente corresponde à busca.' : 'Nenhum cliente cadastrado.'}</span></div>}
      </section>
    </div>
  </>;
}

function QuotesPage({ products, materials = [], expenses, quotes, customers = [], profiles, onRun, onQuoteUpdated, user, profile, activeDreReport, rateio, onNavigate }) {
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
    customerId: '', customer: '', customerDocument: '', customerTradeName: '',
    customerStreet: '', customerNumber: '', customerComplement: '', customerNeighborhood: '',
    customerCity: '', customerState: '', customerPostalCode: '', customerEmail: '',
    customerPhone: '', customerParticularidades: '',
    items: [emptyQuoteLine()], discountPercent: '0',
    includeDisplacement: false, displacement: '',
    includeInstallation: false, installationCost: '',
    validityDays: '30', paymentMethod: 'Pix', installments: '1',
    sourceDocumentNumber: '', sourceDocumentDate: '',
  });
  const [quoteImporting, setQuoteImporting] = useState(false);
  const [quoteImportError, setQuoteImportError] = useState('');
  const quoteFileInput = useRef(null);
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
  const unavailableQuoteCustomer = Boolean(
    revisionQuote && quoteDraft.customer
      && !customers.some((customer) => customer.id === quoteDraft.customerId),
  );
  const quoteCustomerSelectValue = unavailableQuoteCustomer
    ? quoteDraft.customerId || '__snapshot__'
    : quoteDraft.customerId;

  const eligibleProducts = useMemo(
    () => (products || []).filter(
      (item) => item.status !== 'inactive'
        && item.status !== 'draft'
        && String(item.name || '').trim().toLocaleLowerCase('pt-BR') !== 'painel acm',
    ),
    [products],
  );

  function productForQuoteLine(line) {
    return eligibleProducts.find((item) => item.id === line.productId)
      || eligibleProducts.find((item) => normalizeProductName(item.name) === normalizeProductName(line.productName));
  }

  function hasExceededStock(quote) {
    if (!quote) return false;
    const requested = new Map();
    for (const line of quoteLineItems(quote)) {
      const product = productForQuoteLine(line);
      if (!product) return true;
      requested.set(product.id, (requested.get(product.id) || 0) + (Number(line.quantity) || 0));
    }
    return Array.from(requested.entries()).some(([productId, quantity]) => {
      const product = eligibleProducts.find((item) => item.id === productId);
      return quantity > (Number(product?.stock) || 0);
    });
  }

  function openQuoteForm(quote = null) {
    setRevisionQuote(quote);
    setQuoteImportError('');
    setQuoteImporting(false);
    if (quote) {
      const installments = Number(quote.installmentCount)
        || Number(String(quote.paymentTerms || '').match(/\d+/)?.[0])
        || 1;
      const items = quoteLineItems(quote).map((line) => {
        const product = eligibleProducts.find((item) => item.id === line.productId)
          || eligibleProducts.find((item) => normalizeProductName(item.name) === normalizeProductName(line.productName));
        return {
          productId: product?.id || '',
          productName: line.productName || product?.name || '',
          description: line.description || '',
          quantity: String(line.quantity || 1),
          margin: String(line.margin ?? quote.margin ?? 30),
          unitPrice: String(line.listUnitPrice ?? line.unitPrice ?? ''),
          priceSource: line.priceSource || 'manual',
        };
      });
      setQuoteDraft({
        customerId: quote.customerId || '',
        customer: quote.customer || '',
        customerDocument: quote.customerDocument || '',
        customerTradeName: quote.customerTradeName || '',
        customerStreet: quote.customerStreet || '',
        customerNumber: quote.customerNumber || '',
        customerComplement: quote.customerComplement || '',
        customerNeighborhood: quote.customerNeighborhood || '',
        customerCity: quote.customerCity || '',
        customerState: quote.customerState || '',
        customerPostalCode: quote.customerPostalCode || '',
        customerEmail: quote.customerEmail || '',
        customerPhone: quote.customerPhone || '',
        customerParticularidades: quote.customerParticularidades || '',
        items: items.length ? items : [emptyQuoteLine()],
        discountPercent: String(quote.discountPercent || 0),
        includeDisplacement: Boolean(quote.includeDisplacement || Number(quote.displacement) > 0),
        displacement: quote.displacement == null ? '' : String(quote.displacement),
        includeInstallation: Boolean(quote.includeInstallation || Number(quote.installationCost) > 0),
        installationCost: quote.installationCost == null ? '' : String(quote.installationCost),
        validityDays: String(quote.validityDays || 30),
        paymentMethod: ['Pix', 'Cartão', 'Boleto'].includes(quote.paymentMethod) ? quote.paymentMethod : 'Pix',
        installments: String(Math.min(12, Math.max(1, installments))),
        sourceDocumentNumber: quote.sourceDocumentNumber || '',
        sourceDocumentDate: quote.sourceDocumentDate || '',
      });
    } else {
      setQuoteDraft({
        customerId: '',
        customer: '', customerDocument: '',
        customerTradeName: '',
        customerStreet: '', customerNumber: '', customerNeighborhood: '',
        customerComplement: '',
        customerCity: '', customerState: '', customerPostalCode: '',
        customerEmail: '', customerPhone: '', customerParticularidades: '',
        items: [emptyQuoteLine()], discountPercent: '0',
        includeDisplacement: false, displacement: '',
        includeInstallation: false, installationCost: '',
        validityDays: '30', paymentMethod: 'Pix', installments: '1',
        sourceDocumentNumber: '', sourceDocumentDate: '',
      });
    }
    setModal(true);
  }

  function updateQuoteDraft(field, value) {
    setQuoteDraft((current) => ({ ...current, [field]: value }));
  }

  function selectQuoteCustomer(customerId) {
    const customer = customers.find((item) => item.id === customerId);
    setQuoteDraft((current) => ({
      ...current,
      customerId: customer?.id || '',
      customer: customer?.razao_social || '',
      customerDocument: customer?.cnpj || '',
      customerTradeName: customer?.nome_fantasia || '',
      customerStreet: customer?.logradouro || '',
      customerNumber: customer?.numero || '',
      customerComplement: customer?.complemento || '',
      customerNeighborhood: customer?.bairro || '',
      customerCity: customer?.municipio || '',
      customerState: customer?.uf || '',
      customerPostalCode: customer?.cep || '',
      customerEmail: customer?.email || '',
      customerPhone: customer?.telefone || '',
      customerParticularidades: customer?.particularidades || '',
    }));
  }

  function updateQuoteLine(index, field, value) {
    setQuoteDraft((current) => ({
      ...current,
      items: current.items.map((line, lineIndex) => {
        if (lineIndex !== index) return line;
        if (field === 'productId') {
          const product = eligibleProducts.find((item) => item.id === value);
          const unitCost = product ? productCost(product, products, expenses, activeDreReport, materials, rateio) : 0;
          const suggestedPrice = suggestedSellingPrice(unitCost, asNumber(line.margin), rateio);
          return {
            ...line,
            productId: value,
            productName: product?.name || line.productName,
            unitPrice: line.priceSource === 'document' ? line.unitPrice : product && suggestedPrice != null ? String(roundMoney(suggestedPrice)) : '',
            priceSource: line.priceSource === 'document' ? 'document' : 'suggested',
          };
        }
        if (field === 'margin') {
          const product = eligibleProducts.find((item) => item.id === line.productId);
          const unitCost = product ? productCost(product, products, expenses, activeDreReport, materials, rateio) : 0;
          const suggestedPrice = suggestedSellingPrice(unitCost, asNumber(value), rateio);
          return {
            ...line,
            margin: value,
            unitPrice: line.priceSource === 'document' ? line.unitPrice
              : product && suggestedPrice != null ? String(roundMoney(suggestedPrice)) : '',
            priceSource: line.priceSource === 'document' ? 'document' : 'suggested',
          };
        }
        return {
          ...line,
          [field]: value,
          ...(field === 'unitPrice' ? { priceSource: 'manual' } : {}),
        };
      }),
    }));
  }

  async function importQuoteFile(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setQuoteImporting(true);
    setQuoteImportError('');
    try {
      const importedQuote = await parseQuotePdf(file);
      const importedCustomer = customers.find((customer) => (
        normalizeProductName(customer.razao_social) === normalizeProductName(importedQuote.customer)
        || normalizeProductName(customer.nome_fantasia) === normalizeProductName(importedQuote.customer)
      ));
      const items = importedQuote.items.map((line) => {
        const product = eligibleProducts.find(
          (item) => normalizeProductName(item.name) === normalizeProductName(line.productName),
        );
        const cost = product ? productCost(product, products, expenses, activeDreReport, materials, rateio) : 0;
        const margin = cost > 0 ? roundMoney((line.unitPrice / cost - 1) * 100) : 30;
        return {
          productId: product?.id || '',
          productName: product?.name || line.productName,
          description: line.description,
          quantity: String(line.quantity),
          margin: String(margin),
          unitPrice: String(line.unitPrice),
          priceSource: 'document',
        };
      });
      setQuoteDraft((current) => ({
        ...current,
        ...(importedCustomer ? {
          customerId: importedCustomer.id,
          customer: importedCustomer.razao_social,
          customerDocument: importedCustomer.cnpj,
          customerTradeName: importedCustomer.nome_fantasia || '',
          customerStreet: importedCustomer.logradouro || '',
          customerNumber: importedCustomer.numero || '',
          customerComplement: importedCustomer.complemento || '',
          customerNeighborhood: importedCustomer.bairro || '',
          customerCity: importedCustomer.municipio || '',
          customerState: importedCustomer.uf || '',
          customerPostalCode: importedCustomer.cep || '',
          customerEmail: importedCustomer.email || '',
          customerPhone: importedCustomer.telefone || '',
          customerParticularidades: importedCustomer.particularidades || '',
        } : {}),
        items: items.length ? items : [emptyQuoteLine()],
        validityDays: importedQuote.validityDays ? String(importedQuote.validityDays) : current.validityDays,
        sourceDocumentNumber: importedQuote.sourceDocumentNumber,
        sourceDocumentDate: importedQuote.sourceDocumentDate,
      }));
    } catch (error) {
      setQuoteImportError(userError(error));
    } finally {
      setQuoteImporting(false);
      input.value = '';
    }
  }

  async function saveQuote(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!quoteDraft.customer.trim() || (!quoteDraft.customerId && !revisionQuote)) {
      await onRun(async () => { throw new Error('Selecione um cliente cadastrado para o orçamento.'); });
      return;
    }
    const draftItems = quoteDraft.items || [];
    if (!draftItems.length || draftItems.some((line) => !eligibleProducts.some((item) => item.id === line.productId))) {
      await onRun(async () => { throw new Error('Selecione um produto cadastrado para cada item antes de salvar o orçamento.'); });
      return;
    }
    if (draftItems.some((line) => !Number.isInteger(asNumber(line.quantity)) || asNumber(line.quantity) <= 0
      || String(line.unitPrice ?? '').trim() === ''
      || !Number.isFinite(Number(line.unitPrice)) || Number(line.unitPrice) < 0)) {
      await onRun(async () => { throw new Error('Confira a quantidade e o preço de cada item do orçamento.'); });
      return;
    }
    const discountPercent = asNumber(data.get('discountPercent'));
    const validityDays = asNumber(data.get('validityDays'));
    const displacementRaw = String(data.get('displacement') ?? '').trim();
    const installationCostRaw = String(data.get('installationCost') ?? '').trim();
    const displacement = quoteDraft.includeDisplacement ? Number(displacementRaw) : 0;
    const installationCost = quoteDraft.includeInstallation ? Number(installationCostRaw) : 0;
    if ((quoteDraft.includeDisplacement
      && (!displacementRaw || !Number.isFinite(displacement) || displacement < 0))
      || (quoteDraft.includeInstallation
        && (!installationCostRaw || !Number.isFinite(installationCost) || installationCost < 0))) {
      await onRun(async () => { throw new Error('Informe um custo válido para cada opção adicional marcada.'); });
      return;
    }
    const items = draftItems.map((line) => {
      const product = eligibleProducts.find((item) => item.id === line.productId);
      const quantity = asNumber(line.quantity);
      const margin = asNumber(line.margin);
      const unitCost = productCost(product, products, expenses, activeDreReport, materials, rateio);
      const suggestedUnitPrice = suggestedSellingPrice(unitCost, margin, rateio);
      const listUnitPrice = roundMoney(line.unitPrice === '' ? (suggestedUnitPrice ?? 0) : asNumber(line.unitPrice));
      const unitPrice = roundMoney(listUnitPrice * (1 - discountPercent / 100));
      const subtotal = roundMoney(quantity * listUnitPrice);
      const total = roundMoney(quantity * unitPrice);
      return {
        productId: product.id,
        productName: product.name,
        description: String(line.description || '').trim(),
        quantity,
        unitCost,
        listUnitPrice,
        unitPrice,
        margin,
        discountPercent,
        discountAmount: roundMoney(subtotal - total),
        subtotal,
        total,
        suggestedUnitPrice,
        priceSource: line.priceSource,
      };
    });
    const firstItem = items[0];
    const subtotal = roundMoney(items.reduce((sum, item) => sum + item.subtotal, 0));
    const total = roundMoney(
      items.reduce((sum, item) => sum + item.total, 0) + displacement + installationCost,
    );
    const createdAt = new Date();
    const validUntilDate = new Date(createdAt);
    validUntilDate.setDate(validUntilDate.getDate() + validityDays);
    const paymentMethod = String(data.get('paymentMethod') || '');
    const installmentCount = paymentMethod === 'Pix' ? 1 : asNumber(data.get('installments'));
    const quote = {
      customerId: quoteDraft.customerId || '',
      customer: quoteDraft.customer.trim(),
      customerDocument: String(data.get('customerDocument') || '').trim(),
      customerTradeName: quoteDraft.customerTradeName || '',
      customerStreet: String(data.get('customerStreet') || '').trim(),
      customerNumber: String(data.get('customerNumber') || '').trim(),
      customerComplement: quoteDraft.customerComplement || '',
      customerNeighborhood: String(data.get('customerNeighborhood') || '').trim(),
      customerCity: String(data.get('customerCity') || '').trim(),
      customerState: String(data.get('customerState') || '').trim().toUpperCase(),
      customerPostalCode: String(data.get('customerPostalCode') || '').trim(),
      customerEmail: quoteDraft.customerEmail || '',
      customerPhone: quoteDraft.customerPhone || '',
      customerParticularidades: quoteDraft.customerParticularidades || '',
      items,
      productId: firstItem.productId,
      productName: firstItem.productName,
      quantity: firstItem.quantity,
      unitCost: firstItem.unitCost,
      listUnitPrice: firstItem.listUnitPrice,
      unitPrice: firstItem.unitPrice,
      margin: firstItem.margin,
      discountPercent,
      discountAmount: roundMoney(items.reduce((sum, item) => sum + item.discountAmount, 0)),
      subtotal,
      total,
      includeDisplacement: quoteDraft.includeDisplacement,
      displacement: roundMoney(displacement),
      includeInstallation: quoteDraft.includeInstallation,
      installationCost: roundMoney(installationCost),
      suggestedUnitPrice: firstItem.suggestedUnitPrice,
      sourceDocumentNumber: quoteDraft.sourceDocumentNumber || '',
      sourceDocumentDate: quoteDraft.sourceDocumentDate || '',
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
      const quoteNumber = await nextQuoteNumber();
      await addDoc(collection(db, 'quotes'), { ...quote, quoteNumber });
      setModal(false);
      setRevisionQuote(null);
    });
  }

  async function approveQuoteItem(quote) {
    await onRun(async () => {
      const approval = await approveQuote(quote, user.uid, profile?.name || user.email);
      onQuoteUpdated(approval.quote);
      return approval;
    }, undefined, {
      action: 'approve',
      entity: 'quote',
      entityId: quote.id,
      sourceScreen: 'orcamentos',
      summary: `Aprovou o orçamento de ${quote.customer} para ${quoteLineItems(quote).map((item) => item.productName).join(', ')}.`,
    });
  }

  async function rejectQuoteItem(quote) {
    if (!window.confirm(`Recusar o orçamento de ${quote.customer}? Ele continuará no histórico e poderá ser revisado depois.`)) return;
    await onRun(() => rejectQuote(quote, user.uid, profile?.name || user.email), undefined, {
      action: 'reject',
      entity: 'quote',
      entityId: quote.id,
      sourceScreen: 'orcamentos',
      summary: `Recusou o orçamento de ${quote.customer} para ${quoteLineItems(quote).map((item) => item.productName).join(', ')}.`,
    });
  }

  async function removeRejectedQuote(quote) {
    if (!window.confirm(`Excluir permanentemente o orçamento recusado de ${quote.customer}?`)) return;
    await onRun(() => deleteRejectedQuote(quote.id), undefined, {
      action: 'delete',
      entity: 'quote',
      entityId: quote.id,
      sourceScreen: 'orcamentos',
      summary: `Excluiu o orçamento recusado de ${quote.customer} para ${quoteLineItems(quote).map((item) => item.productName).join(', ')}.`,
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
    if (quoteLineItems(quote).some((item) => Number(item.unitPrice) < Number(item.unitCost))) {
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
    if (quoteLineItems(quote).some((item) => Number(item.unitPrice) < Number(item.unitCost)) && justification.length < 10) {
      return onRun(async () => { throw new Error('Justificativa obrigatória: informe pelo menos 10 caracteres para liberar esta venda.'); });
    }
    return onRun(async () => {
      const result = await finalizeQuoteSale(
        quote,
        justification,
        user.uid,
        profile?.name || user.email,
      );
      onQuoteUpdated(result.quote);
      return result;
    }, undefined, {
      action: 'finalize',
      entity: 'quote',
      entityId: quote.id,
      sourceScreen: 'orcamentos',
      summary: `Registrou a venda do orçamento de ${quote.customer} para ${quoteLineItems(quote).map((item) => item.productName).join(', ')}.`,
    });
  }

  function quoteSummary(quote) {
    const items = quoteLineItems(quote);
    return [
      `Orçamento para ${quote.customer}`,
      ...items.map((item) => `${item.productName} · ${item.quantity} un. × ${money(item.unitPrice)}${item.description ? ` · ${item.description}` : ''}`),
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
        summary: `Cancelou fora do prazo o orçamento de ${outOfTermQuote.customer} (${quoteLineItems(outOfTermQuote).map((item) => item.productName).join(', ')}): ${outOfTermReason.trim()}.`,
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
      async () => {
        const cancellation = await cancelQuoteExceptionally(
          exceptionalQuote,
          exceptionalReason,
          user.uid,
          profile?.name || user.email,
        );
        onQuoteUpdated(cancellation.quote);
        return cancellation;
      },
      undefined,
      {
        action: 'cancel_exceptionally',
        entity: 'quote',
        entityId: exceptionalQuote.id,
        sourceScreen: 'orcamentos',
        summary: `Cancelou excepcionalmente o orçamento de ${exceptionalQuote.customer} (${quoteLineItems(exceptionalQuote).map((item) => item.productName).join(', ')}): ${exceptionalReason.trim()}.`,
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
    { title: 'Cancelados excepcionalmente', icon: CircleDollarSign, tone: 'amber', count: quotes.filter((quote) => (quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled') && inSummaryPeriod(quote.exceptionalCancelledAt || quote.createdAt)).length },
  ];
  const sortedQuotes = quotes.slice().sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt));
  const filteredQuotes = sortedQuotes.filter((quote) => {
    const customerMatches = String(quote.customer || '').toLocaleLowerCase('pt-BR').includes(customerFilter.trim().toLocaleLowerCase('pt-BR'));
    const quoteDate = dateFilterValue(quote.createdAt);
    const dateMatches = (!quoteDateFrom || (quoteDate && quoteDate >= quoteDateFrom))
      && (!quoteDateTo || (quoteDate && quoteDate <= quoteDateTo));
    const isCancelled = Boolean(quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled' || quote.outOfTermCancelled);
    const expired = isQuoteExpired(quote) && quote.status !== 'effective' && !isCancelled;
    const quoteStatus = quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled' ? 'exceptional'
      : quote.outOfTermCancelled ? 'out-of-term'
        : quote.status === 'effective' ? 'sold'
          : quote.status === 'rejected' ? 'rejected'
            : quote.status === 'approved' ? 'approved'
              : expired ? 'expired'
                : quote.status === 'pending' ? 'pending' : 'open';
    return customerMatches && dateMatches && (!statusFilter || quoteStatus === statusFilter);
  });
  const draftRequirements = new Map();
  for (const line of quoteDraft.items || []) {
    const product = eligibleProducts.find((item) => item.id === line.productId);
    if (product) draftRequirements.set(product.id, (draftRequirements.get(product.id) || 0) + asNumber(line.quantity));
  }
  const draftExceedsStock = Array.from(draftRequirements.entries()).some(([productId, quantity]) => {
    const product = eligibleProducts.find((item) => item.id === productId);
    return quantity > (Number(product?.stock) || 0);
  });
  const draftBelowCostItems = (quoteDraft.items || []).filter((line) => {
    const product = eligibleProducts.find((item) => item.id === line.productId);
    const cost = product ? productCost(product, products, expenses, activeDreReport, materials, rateio) : 0;
    const netOfFixedExpenses = rateio.metodo_rateio_padrao === 'percentage'
      ? 1 - rateio.percentual_despesa_fixa / 100 : 1;
    return product && asNumber(line.unitPrice) * (1 - asNumber(quoteDraft.discountPercent) / 100) * netOfFixedExpenses < cost;
  });
  const draftTotal = roundMoney((quoteDraft.items || []).reduce((sum, line) => (
    sum + asNumber(line.quantity) * asNumber(line.unitPrice) * (1 - asNumber(quoteDraft.discountPercent) / 100)
  ), 0)
    + (quoteDraft.includeDisplacement ? asNumber(quoteDraft.displacement) : 0)
    + (quoteDraft.includeInstallation ? asNumber(quoteDraft.installationCost) : 0));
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
    <div className="quote-info"><Tag size={18} /><span>O preço sugerido considera custo + margem e pode ser editado. Pix é à vista; Cartão e Boleto permitem até 12 parcelas. O desconto é aplicado aos produtos; deslocamento e instalação são somados sem desconto. Se o valor líquido ficar abaixo do custo, será necessária uma justificativa ao registrar a venda.</span></div>
    <section className="quote-cards" aria-label="Orçamentos">
      {filteredQuotes.map((quote) => {
        const isOutOfTermCancelled = Boolean(quote.outOfTermCancelled);
        const isExceptionallyCancelled = Boolean(
          quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled',
        );
        const isCancelled = isOutOfTermCancelled || isExceptionallyCancelled;
        const expired = isQuoteExpired(quote) && quote.status !== 'effective' && !isCancelled;
        const exceedsStock = hasExceededStock(quote);
        const canCancelOutOfTerm = !isCancelled
          && isQuoteExpired(quote)
          && ['approved', 'effective'].includes(quote.status);
        const canCancelExceptionally = !isCancelled
          && ['approved', 'effective'].includes(quote.status);
        const quoteItems = quoteLineItems(quote);
        const belowCostItems = quoteItems.filter((item) => Number(item.unitPrice) < Number(item.unitCost));
        const totalQuantity = quoteItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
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
        const quoteDisplayItems = quoteDisplayLineItems(quote);
        return <article className="quote-card" key={quote.id}>
          <header className="quote-card-header">
            <div className="quote-card-customer">
              <span className="quote-card-label">Cliente</span>
              <strong>{quote.customer}</strong>
              {Number(quote.revisionNumber) > 1 && <small>Revisão {quote.revisionNumber}</small>}
              {quote.customerDocument && <small>CPF/CNPJ: {quote.customerDocument}</small>}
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
              <span>Itens do orçamento ({quoteDisplayItems.length})</span>
              {quoteDisplayItems.map((item, index) => <div className="quote-card-line" key={`${item.productId || item.productName}-${index}`}>
                <strong>{item.productName || 'Produto'}</strong>
                <small>{item.isAdditionalCost ? `${item.description} · ${money(item.unitPrice)}` : `${item.quantity} un. · ${money(item.unitPrice)} / un.${item.description ? ` · ${item.description}` : ''}`}</small>
              </div>)}
            </div>
            <div className="quote-card-detail">
              <span>Datas</span>
              <p><small>Orçamento</small><strong>{dateLabel(quote.createdAt)}</strong></p>
              <p><small>Válido até</small><strong>{dateOnlyLabel(quote.validUntil)}</strong></p>
            </div>
            <div className="quote-card-detail">
              <span>Quantidade e pagamento</span>
              <p><small>Quantidade total</small><strong>{totalQuantity}</strong></p>
              <p><small>{quote.paymentMethod || 'Pagamento'}</small><strong>{quote.paymentTerms || '—'}</strong></p>
            </div>
            <div className="quote-card-detail">
              <span>Custos e desconto</span>
              {quoteItems.map((item, index) => <p key={`${item.productId || item.productName}-cost-${index}`}><small>{item.productName}</small><strong>{money(item.unitCost)} custo · {money(item.unitPrice)} preço</strong></p>)}
              <p><small>Desconto</small><strong>{Number(quote.discountPercent) || 0}% · {money(quote.discountAmount)}</strong></p>
              {belowCostItems.length > 0 && <small className="warning-text">Preço abaixo do custo: {belowCostItems.map((item) => item.productName).join(', ')}</small>}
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
            {!isExceptionallyCancelled && ['approved', 'effective'].includes(quote.status) && <button type="button" className="secondary-button" onClick={() => exportQuotePdf(quote, onRun)}><Download size={14} /> Exportar PDF</button>}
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
    {outOfTermQuote && <Modal title="Cancelar orçamento fora do prazo" onClose={() => { setOutOfTermQuote(null); setOutOfTermReason(''); }}><form className="modal-form" onSubmit={confirmOutOfTermCancel}><div className="cost-note"><Ban size={18} /><p><strong>{outOfTermQuote.customer}</strong> · {quoteLineItems(outOfTermQuote).map((item) => item.productName).join(', ')} · vencido em {dateOnlyLabel(outOfTermQuote.validUntil)}. Após confirmar, o orçamento não poderá ser editado.</p></div><Field label="Justificativa obrigatória (mínimo 10 caracteres)"><textarea name="justification" required minLength="10" rows="4" value={outOfTermReason} onChange={(event) => setOutOfTermReason(event.currentTarget.value)} placeholder="Informe o motivo do cancelamento fora do prazo…" autoFocus /></Field><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => { setOutOfTermQuote(null); setOutOfTermReason(''); }}>Voltar</button><button className="primary-button" disabled={outOfTermReason.trim().length < 10}><Ban size={15} /> Confirmar cancelamento</button></div></form></Modal>}
    {exceptionalQuote && <Modal title="Cancelamento excepcional do orçamento" onClose={() => { setExceptionalQuote(null); setExceptionalReason(''); }}><form className="modal-form" onSubmit={confirmExceptionalCancel}><div className="cost-note"><Ban size={18} /><p><strong>{exceptionalQuote.customer}</strong> · {quoteLineItems(exceptionalQuote).map((item) => item.productName).join(', ')}. Este orçamento já foi aprovado ou teve a venda registrada. O cancelamento não poderá ser desfeito.</p></div><Field label="Justificativa obrigatória (mínimo 10 caracteres)"><textarea name="justification" required minLength="10" rows="4" value={exceptionalReason} onChange={(event) => setExceptionalReason(event.currentTarget.value)} placeholder="Informe o motivo do cancelamento excepcional…" autoFocus /></Field><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => { setExceptionalQuote(null); setExceptionalReason(''); }}>Voltar</button><button className="primary-button" disabled={exceptionalReason.trim().length < 10}><Ban size={15} /> Confirmar cancelamento</button></div></form></Modal>}
    {belowCostQuote && <Modal title="Autorizar venda abaixo do custo" onClose={() => setBelowCostQuote(null)}><form className="modal-form" onSubmit={authorizeBelowCost}><div className="cost-note"><ShieldCheck size={18} /><p>{quoteLineItems(belowCostQuote).filter((item) => Number(item.unitPrice) < Number(item.unitCost)).map((item) => `${item.productName}: ${money(item.unitPrice)} / un. (custo ${money(item.unitCost)})`).join('; ')}. Registre a justificativa para liberar a venda.</p></div><Field label="Justificativa (mínimo 10 caracteres)"><textarea name="justification" required minLength="10" rows="4" autoFocus /></Field><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setBelowCostQuote(null)}>Cancelar</button><button className="primary-button"><ShieldCheck size={16} /> Registrar venda</button></div></form></Modal>}
    {shareQuote && <Modal title="Compartilhar orçamento pelo chat" onClose={() => !sharing && setShareQuote(null)} closeDisabled={sharing}><form className="modal-form" onSubmit={shareQuoteByChat}>
      {shareError && <p className="error-text" role="alert">{shareError}</p>}
      <Field label="Membro da equipe"><select required value={shareRecipientId} onChange={(event) => setShareRecipientId(event.currentTarget.value)} disabled={contactsLoading || !shareContacts.length}><option value="">{contactsLoading ? 'Carregando membros…' : 'Selecione quem receberá'}</option>{shareContacts.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field>
      <Field label="Resumo da mensagem"><textarea value={shareText} onChange={(event) => setShareText(event.currentTarget.value)} required maxLength="2000" rows="8" /></Field>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShareQuote(null)} disabled={sharing}>Cancelar</button><button className="primary-button" disabled={sharing || contactsLoading || !shareRecipientId || !shareText.trim()}><Send size={16} />{sharing ? 'Enviando…' : 'Enviar pelo chat'}</button></div>
    </form></Modal>}
    {previewQuote && <Modal title="Visualizar orçamento" onClose={() => setPreviewQuote(null)} className="quote-preview-modal" hideCloseButton={false}><QuotePreview quote={previewQuote} pending={previewQuote.status === 'pending'} /></Modal>}
    {modal && <Modal title={revisionQuote ? 'Revisar orçamento' : 'Criar orçamento'} onClose={() => !quoteImporting && setModal(false)} closeDisabled={quoteImporting}><form className="modal-form" onSubmit={saveQuote}>
      {revisionQuote && <div className="quote-info"><RotateCcw size={17} /><span>Será criada uma nova versão pendente. O orçamento recusado continuará preservado no histórico.</span></div>}
      {!revisionQuote && <div className="quote-import-actions">
        <input ref={quoteFileInput} type="file" accept=".pdf,application/pdf" hidden onChange={importQuoteFile} />
        <button type="button" className="secondary-button" disabled={quoteImporting} onClick={() => quoteFileInput.current?.click()}><Upload size={15} />{quoteImporting ? 'Lendo PDF…' : 'Importar orçamento em PDF'}</button>
        <span>PDF pesquisável, até 10 MB</span>
      </div>}
      {quoteImportError && <p className="error-text" role="alert">{quoteImportError}</p>}
      {quoteDraft.sourceDocumentNumber && <div className="quote-info"><FileText size={17} /><span>Documento importado: {quoteDraft.sourceDocumentNumber}{quoteDraft.sourceDocumentDate ? ` · ${quoteDraft.sourceDocumentDate}` : ''}. Confira os dados, selecione o cliente correspondente no cadastro e revise os produtos.</span></div>}
      <Field label="Cliente cadastrado">
        <select required value={quoteCustomerSelectValue} onChange={(event) => {
          const nextCustomerId = event.currentTarget.value;
          if (nextCustomerId === '__snapshot__') return;
          if (customers.some((customer) => customer.id === nextCustomerId) || !nextCustomerId) {
            selectQuoteCustomer(nextCustomerId);
          }
        }}>
          <option value="">Selecione um cliente</option>
          {unavailableQuoteCustomer && <option value={quoteCustomerSelectValue}>{quoteDraft.customer} (dados desta versão)</option>}
          {customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.razao_social}{customer.nome_fantasia ? ` · ${customer.nome_fantasia}` : ''} · {customer.cnpj}</option>)}
        </select>
      </Field>
      {quoteDraft.customer && <div className="quote-selected-client">
        <div><strong>{quoteDraft.customer}</strong>{quoteDraft.customerTradeName && <small>{quoteDraft.customerTradeName}</small>}</div>
        <span>{quoteDraft.customerDocument || 'CNPJ não informado'}</span>
        <small>{[quoteDraft.customerStreet, quoteDraft.customerNumber, quoteDraft.customerComplement, quoteDraft.customerNeighborhood, quoteDraft.customerCity, quoteDraft.customerState, quoteDraft.customerPostalCode].filter(Boolean).join(', ') || 'Endereço não informado'}</small>
        <small>{[quoteDraft.customerPhone, quoteDraft.customerEmail].filter(Boolean).join(' · ') || 'Telefone e e-mail não informados'}</small>
      </div>}
      {quoteDraft.customerParticularidades && <div className="quote-client-particularities"><strong>Particularidades do Cliente</strong><p>{quoteDraft.customerParticularidades}</p></div>}
      {!customers.length && !quoteDraft.customer && <div className="quote-info"><Building2 size={17} /><span>Nenhum cliente cadastrado ainda. <button type="button" className="text-button" onClick={() => onNavigate?.('clientes')}>Abrir Cadastro de Clientes</button></span></div>}
      <Field label="CPF/CNPJ do cliente (opcional)"><input name="customerDocument" type="text" inputMode="numeric" maxLength={18} value={quoteDraft.customerDocument} onChange={(event) => updateQuoteDraft('customerDocument', event.currentTarget.value)} placeholder="000.000.000-00 ou 00.000.000/0000-00" /></Field>
      <div className="field-grid">
        <Field label="Logradouro (opcional)"><input name="customerStreet" value={quoteDraft.customerStreet} onChange={(event) => updateQuoteDraft('customerStreet', event.currentTarget.value)} maxLength={120} /></Field>
        <Field label="Número (opcional)"><input name="customerNumber" value={quoteDraft.customerNumber} onChange={(event) => updateQuoteDraft('customerNumber', event.currentTarget.value)} maxLength={20} /></Field>
      </div>
      <Field label="Complemento (opcional)"><input name="customerComplement" value={quoteDraft.customerComplement} onChange={(event) => updateQuoteDraft('customerComplement', event.currentTarget.value)} maxLength={120} /></Field>
      <div className="field-grid">
        <Field label="Bairro (opcional)"><input name="customerNeighborhood" value={quoteDraft.customerNeighborhood} onChange={(event) => updateQuoteDraft('customerNeighborhood', event.currentTarget.value)} maxLength={80} /></Field>
        <Field label="Cidade (opcional)"><input name="customerCity" value={quoteDraft.customerCity} onChange={(event) => updateQuoteDraft('customerCity', event.currentTarget.value)} maxLength={80} /></Field>
      </div>
      <div className="field-grid">
        <Field label="UF (opcional)"><input name="customerState" value={quoteDraft.customerState} onChange={(event) => updateQuoteDraft('customerState', event.currentTarget.value)} maxLength={2} /></Field>
        <Field label="CEP (opcional)"><input name="customerPostalCode" value={quoteDraft.customerPostalCode} onChange={(event) => updateQuoteDraft('customerPostalCode', event.currentTarget.value)} maxLength={9} inputMode="numeric" placeholder="00000-000" /></Field>
      </div>
      <div className="quote-line-editors">
        {(quoteDraft.items || []).map((line, index) => {
          const product = eligibleProducts.find((item) => item.id === line.productId);
          const unitCost = product ? productCost(product, products, expenses, activeDreReport, materials, rateio) : 0;
          const suggestedPrice = product ? suggestedSellingPrice(unitCost, asNumber(line.margin), rateio) : 0;
          return <section className="quote-line-editor" key={`quote-line-${index}`}>
            <div className="quote-line-heading"><strong>Item {index + 1}</strong>{quoteDraft.items.length > 1 && <button type="button" className="text-button" onClick={() => setQuoteDraft((current) => ({ ...current, items: current.items.filter((_, itemIndex) => itemIndex !== index) }))}>Remover item</button>}</div>
            <Field label="Produto cadastrado"><select required value={line.productId} onChange={(event) => updateQuoteLine(index, 'productId', event.currentTarget.value)}><option value="" disabled>{line.productName ? `Selecione um produto para "${line.productName}"` : 'Selecione um produto'}</option>{eligibleProducts.map((item) => <option value={item.id} key={item.id}>{item.name} · custo {money(productCost(item, products, expenses, activeDreReport, materials, rateio))} · estoque {item.stock}</option>)}</select></Field>
            <div className="field-grid">
              <Field label="Quantidade"><input type="number" min="1" step="1" required value={line.quantity} onChange={(event) => updateQuoteLine(index, 'quantity', event.currentTarget.value)} /></Field>
              <Field label="Margem desejada (%)"><input type="number" min="-100" step="0.1" value={line.margin} onChange={(event) => updateQuoteLine(index, 'margin', event.currentTarget.value)} /></Field>
            </div>
            <Field label="Preço unitário antes do desconto (R$)"><input type="number" min="0" step="0.01" required value={line.unitPrice} onChange={(event) => updateQuoteLine(index, 'unitPrice', event.currentTarget.value)} /></Field>
            {product && <p className="muted">Preço sugerido (custo + despesas + margem): <strong>{suggestedPriceLabel(suggestedPrice)}</strong> <button type="button" className="text-button" disabled={suggestedPrice == null} onClick={() => updateQuoteLine(index, 'unitPrice', String(roundMoney(suggestedPrice)))}>Usar preço sugerido</button></p>}
            <Field label="Descrição do item (opcional)"><textarea rows="2" value={line.description} onChange={(event) => updateQuoteLine(index, 'description', event.currentTarget.value)} placeholder="Detalhes do serviço ou produto" /></Field>
          </section>;
        })}
      </div>
      <button type="button" className="secondary-button quote-add-line" onClick={() => setQuoteDraft((current) => ({ ...current, items: [...current.items, emptyQuoteLine()] }))}><Plus size={15} /> Adicionar item</button>
      <div className="field-grid">
        <div>
          <label className="check-label"><input type="checkbox" checked={quoteDraft.includeDisplacement} onChange={(event) => updateQuoteDraft('includeDisplacement', event.currentTarget.checked)} /> Incluir custo do deslocamento</label>
          <Field label="Custo do deslocamento (R$)"><input name="displacement" type="number" min="0" step="0.01" value={quoteDraft.displacement} onChange={(event) => updateQuoteDraft('displacement', event.currentTarget.value)} disabled={!quoteDraft.includeDisplacement} required={quoteDraft.includeDisplacement} /></Field>
        </div>
        <div>
          <label className="check-label"><input type="checkbox" checked={quoteDraft.includeInstallation} onChange={(event) => updateQuoteDraft('includeInstallation', event.currentTarget.checked)} /> Incluir custo da instalação</label>
          <Field label="Custo da instalação (R$)"><input name="installationCost" type="number" min="0" step="0.01" value={quoteDraft.installationCost} onChange={(event) => updateQuoteDraft('installationCost', event.currentTarget.value)} disabled={!quoteDraft.includeInstallation} required={quoteDraft.includeInstallation} /></Field>
        </div>
      </div>
      {draftExceedsStock && <p className="warning-text" role="alert">Atenção! A quantidade total selecionada supera o estoque de um ou mais produtos.</p>}
      {draftBelowCostItems.length > 0 && <p className="warning-text" role="status">Abaixo do custo: {draftBelowCostItems.map((item) => item.productName).join(', ')}. Será necessária justificativa para registrar a venda.</p>}
      <div className="quote-draft-total"><span>Total do orçamento</span><strong>{money(draftTotal)}</strong></div>
      <div className="field-grid"><Field label="Desconto (%)"><input name="discountPercent" type="number" min="0" max="100" step="0.1" value={quoteDraft.discountPercent} onChange={(event) => updateQuoteDraft('discountPercent', event.currentTarget.value)} /></Field><Field label="Validade"><select name="validityDays" value={quoteDraft.validityDays} onChange={(event) => updateQuoteDraft('validityDays', event.currentTarget.value)}>{!['7', '15', '30', '60'].includes(quoteDraft.validityDays) && <option value={quoteDraft.validityDays}>{quoteDraft.validityDays} dias</option>}<option value="7">7 dias</option><option value="15">15 dias</option><option value="30">30 dias</option><option value="60">60 dias</option></select></Field></div>
      <div className="quote-payment-fields"><Field label="Forma de pagamento"><select name="paymentMethod" value={quoteDraft.paymentMethod} onChange={(event) => updateQuoteDraft('paymentMethod', event.currentTarget.value)}><option value="Pix">Pix</option><option value="Cartão">Cartão</option><option value="Boleto">Boleto</option></select></Field>{quoteDraft.paymentMethod === 'Pix' ? <Field label="Condição de pagamento"><input value="À vista" readOnly /></Field> : <Field label="Condição de pagamento"><select name="installments" value={quoteDraft.installments} onChange={(event) => updateQuoteDraft('installments', event.currentTarget.value)}>{Array.from({ length: 12 }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count} {count === 1 ? 'parcela' : 'parcelas'}</option>)}</select></Field>}</div>
      <div className="cost-note"><Tag size={18} /><p>A data do orçamento será preenchida automaticamente; revisões recebem nova data de cadastro e validade. Pix é à vista; Cartão e Boleto permitem até 12 parcelas. O desconto é aplicado aos produtos; deslocamento e instalação são somados sem desconto.</p></div>
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setModal(false)} disabled={quoteImporting}>Cancelar</button><button className="primary-button" disabled={quoteImporting}><FileText size={16} /> {revisionQuote ? 'Criar nova versão' : 'Salvar orçamento'}</button></div>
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
      || (quotes || []).some((quote) => quote.saleId === sale.id && (quote.outOfTermCancelled || quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled'))
      || (quotes || []).some((quote) => quote.id === sale.quoteId && (quote.outOfTermCancelled || quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled')));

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
      .filter((quote) => quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled')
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
      || (quotes || []).some((quote) => (quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled') && quote.saleId === sale.id);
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
          const canAccessQuoteDocument = hasApprovedQuote
            && !approvedQuote.exceptionalCancelled
            && approvedQuote.status !== 'exceptionally_cancelled';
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
                {canAccessQuoteDocument && <button type="button" className="secondary-button invoice-preview-button" title="Visualizar em tela" aria-label="Visualizar orçamento em tela" onClick={() => setPreviewQuote(approvedQuote)}><Monitor size={15} /></button>}
                {canAccessQuoteDocument && <button type="button" className="secondary-button" onClick={() => exportQuotePdf(approvedQuote, onRun, 'faturamento')}><Download size={14} /> Exportar PDF</button>}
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