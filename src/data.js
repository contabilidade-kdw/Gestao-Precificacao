import { db, demoMode, realtimeSupabase, supabase } from './supabase.js';
import {
  isInvoiceNumberProvided, isSaleInvoiceCancelled, isSaleInvoiceValidated, isValidInvoiceAccessKey,
} from './invoiceAccessKey.js';

const storageKey = 'prisma-demo-data-v1';
const demoAdmin = { uid: 'demo-admin', email: 'admin@prisma.local' };
const demoColleague = { uid: 'demo-colleague', email: 'colega@prisma.local' };
const demoAnalyst = { uid: 'demo-darlan', email: 'darlan@prisma.local' };
const firstQuoteNumber = 2717;
const demoScreenPermissions = ['painel', 'produtos', 'estoque', 'clientes', 'orcamentos', 'vendas', 'faturamento', 'despesas', 'historico', 'chat', 'perfis'];
const timestamp = () => new Date().toISOString();
const makeId = () => Math.random().toString(36).slice(2, 10);
const localDateValue = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
export const isQuoteExpired = (quote) => Boolean(quote?.validUntil && quote.validUntil < localDateValue());
const makeSeedData = () => {
  const now = timestamp();
  return {
    products: [
      { id: 'produto-cafe', name: 'Café especial 250g', sku: 'CAF-250', description: 'Café especial em embalagem de 250g.', purchaseCost: 18, laborCost: 2, packagingCost: 1.5, otherCost: 0.5, monthlyVolume: 100, rateioEnabled: true, stock: 18, margin: 35, createdAt: now },
      { id: 'produto-caneca', name: 'Caneca artesanal', sku: 'CNC-001', description: 'Caneca de cerâmica artesanal.', purchaseCost: 22, laborCost: 7, packagingCost: 3, otherCost: 0, monthlyVolume: 40, rateioEnabled: true, stock: 12, margin: 45, createdAt: now },
    ],
    expenses: [
      { id: 'despesa-energia', user_id: demoAdmin.uid, name: 'Energia elétrica', description: 'Energia elétrica', category: 'Utilidades', origin: 'manual', amount: 120, includedInAllocation: true, createdAt: now },
      { id: 'despesa-internet', user_id: demoAdmin.uid, name: 'Internet', description: 'Internet', category: 'Utilidades', origin: 'manual', amount: 90, includedInAllocation: false, createdAt: now },
    ],
    quotes: [
      { id: 'orcamento-pendente', customer: 'Mariana Costa', productId: 'produto-cafe', productName: 'Café especial 250g', quantity: 3, unitCost: 22.76, unitPrice: 30.72, margin: 35, total: 92.16, status: 'pending', createdBy: demoAdmin.uid, createdByName: 'Administrador demonstração', createdAt: now },
      { id: 'orcamento-efetivado', customer: 'Empório Central', productId: 'produto-caneca', productName: 'Caneca artesanal', quantity: 2, unitCost: 33.1, unitPrice: 48, margin: 45, total: 96, status: 'effective', createdBy: demoAdmin.uid, createdByName: 'Administrador demonstração', approvedBy: demoAdmin.uid, approvedByName: 'Administrador demonstração', approvedAt: now, saleId: 'venda-demo', soldAt: now, createdAt: now },
    ],
    clientes: [],
    sales: [
      { id: 'venda-demo', quoteId: 'orcamento-efetivado', customer: 'Empório Central', productId: 'produto-caneca', productName: 'Caneca artesanal', quantity: 2, unitCost: 33.1, unitPrice: 48, total: 96, justification: '', createdBy: demoAdmin.uid, createdAt: now },
      { id: 'venda-abaixo-custo', customer: 'Loja do Bairro', productId: 'produto-cafe', productName: 'Café especial 250g', quantity: 2, unitCost: 22.76, unitPrice: 18, total: 36, justification: 'Desconto de lançamento aprovado pela gestão.', createdBy: demoAdmin.uid, createdAt: now },
    ],
    stockMovements: [
      { id: 'movimento-cafe-inicial', productId: 'produto-cafe', productName: 'Café especial 250g', type: 'in', quantity: 20, reason: 'Estoque inicial', createdAt: now, createdBy: demoAdmin.uid },
      { id: 'movimento-cafe-venda', productId: 'produto-cafe', productName: 'Café especial 250g', type: 'sale', quantity: 2, reason: 'Venda realizada', createdAt: now, createdBy: demoAdmin.uid },
      { id: 'movimento-caneca-inicial', productId: 'produto-caneca', productName: 'Caneca artesanal', type: 'in', quantity: 14, reason: 'Estoque inicial', createdAt: now, createdBy: demoAdmin.uid },
      { id: 'movimento-caneca-venda', productId: 'produto-caneca', productName: 'Caneca artesanal', type: 'sale', quantity: 2, reason: 'Venda realizada', createdAt: now, createdBy: demoAdmin.uid },
    ],
    stockReportProducts: [],
    stockReportMovements: [],
    materials: [],
    materialMovements: [],
    profiles: [
      { id: demoAdmin.uid, name: 'Administrador demonstração', email: demoAdmin.email, role: 'admin', permissions: ['painel', 'produtos', 'estoque', 'orcamentos', 'vendas', 'despesas', 'historico', 'chat', 'perfis'], active: true, whatsappPhone: '', whatsappOptIn: false, createdAt: now },
      { id: demoColleague.uid, name: 'Colega demonstração', email: demoColleague.email, role: 'custom', permissions: ['historico', 'chat'], active: true, whatsappPhone: '', whatsappOptIn: false, createdAt: now },
      { id: demoAnalyst.uid, name: 'Darlan', email: demoAnalyst.email, role: 'analyst', permissions: demoScreenPermissions, active: true, whatsappPhone: '', whatsappOptIn: false, createdAt: now },
    ],
    dreReports: [],
    dreSettings: [{ id: 'active', reportId: '' }],
    rateioParameters: [],
    auditLogs: [],
    chatConversations: [],
    chatMessages: [],
  };
};

function readData() {
  const saved = localStorage.getItem(storageKey);
  if (!saved) {
    const initialData = makeSeedData();
    localStorage.setItem(storageKey, JSON.stringify(initialData));
    return initialData;
  }
  try {
    const data = JSON.parse(saved);
    if (!Array.isArray(data.expenses)) data.expenses = [];
    for (const expense of data.expenses) {
      if (!expense.user_id) expense.user_id = demoAdmin.uid;
      if (!expense.description) expense.description = expense.name || '';
      if (!expense.category) expense.category = 'Administrativo';
      if (!expense.origin) expense.origin = 'manual';
    }
    if (!Array.isArray(data.dreReports)) data.dreReports = [];
    if (!Array.isArray(data.dreSettings)) data.dreSettings = [{ id: 'active', reportId: '' }];
    if (!Array.isArray(data.rateioParameters)) data.rateioParameters = [];
    if (!Array.isArray(data.auditLogs)) data.auditLogs = [];
    if (!Array.isArray(data.chatConversations)) data.chatConversations = [];
    if (!Array.isArray(data.chatMessages)) data.chatMessages = [];
    if (!Array.isArray(data.clientes)) data.clientes = [];
    if (!Array.isArray(data.stockReportProducts)) data.stockReportProducts = [];
    if (!Array.isArray(data.stockReportMovements)) data.stockReportMovements = [];
    if (!Array.isArray(data.materials)) data.materials = [];
    if (!Array.isArray(data.materialMovements)) data.materialMovements = [];
    if (!Array.isArray(data.profiles)) data.profiles = [];
    if (!data.profiles.some((profile) => profile.id === demoAnalyst.uid)) {
      data.profiles.push({
        id: demoAnalyst.uid,
        name: 'Darlan',
        email: demoAnalyst.email,
        role: 'analyst',
        permissions: demoScreenPermissions,
        active: true,
        whatsappPhone: '',
        whatsappOptIn: false,
        createdAt: timestamp(),
      });
      localStorage.setItem(storageKey, JSON.stringify(data));
    }
    const analystProfile = data.profiles.find((profile) => profile.id === demoAnalyst.uid);
    if (!analystProfile.permissions?.includes('faturamento')) {
      analystProfile.permissions = [...(analystProfile.permissions || []), 'faturamento'];
      localStorage.setItem(storageKey, JSON.stringify(data));
    }
    for (const profile of data.profiles || []) {
      if (typeof profile.whatsappPhone !== 'string') profile.whatsappPhone = '';
      if (typeof profile.whatsappOptIn !== 'boolean') profile.whatsappOptIn = false;
    }
    return data;
  } catch (error) {
    throw new Error(`Os dados locais da demonstração estão inválidos: ${error.message}`);
  }
}

function notifyLocalSubscribers() {
  for (const subscriber of subscribers) subscriber.notify();
}

const subscribers = new Set();
function writeData(mutator) {
  const data = readData();
  mutator(data);
  localStorage.setItem(storageKey, JSON.stringify(data));
  notifyLocalSubscribers();
}

function reserveLocalQuoteNumber(data) {
  const highestAssignedNumber = (data.quotes || []).reduce(
    (highest, quote) => Math.max(highest, Number(quote.quoteNumber) || 0),
    0,
  );
  const nextNumber = Math.max(
    firstQuoteNumber,
    Number(data.quoteNumberSequence) || firstQuoteNumber,
    highestAssignedNumber + 1,
  );
  data.quoteNumberSequence = nextNumber + 1;
  return nextNumber;
}

function throwMissingQuoteNumberFunction(error, functionName) {
  const message = String(error?.message || '');
  if (error?.code === 'PGRST202' && message.includes(`public.${functionName}`)) {
    throw new Error(
      'A numeração sequencial ainda não está disponível no Supabase. Aplique as migrations pendentes e recarregue o schema da API.',
    );
  }
  throw error;
}

function snapshotDocument(item) {
  const data = { ...item };
  return { id: item.id, exists: () => true, data: () => data };
}

function localCollection(name) {
  return { local: true, type: 'collection', name };
}

function localDocument(name, id = makeId()) {
  return { local: true, type: 'document', name, id };
}

function requireLocalDocument(reference) {
  if (!reference?.local || reference.type !== 'document') throw new Error('Referência local de documento inválida.');
  return reference;
}

export function collection(database, name) {
  return localCollection(name);
}

export function where(fieldPath, operator, value) {
  return { local: true, type: 'constraint', fieldPath, operator, value };
}

export function query(reference, ...constraints) {
  return { ...reference, constraints };
}

export function doc(databaseOrCollection, pathOrId, id) {
  if (databaseOrCollection?.type === 'collection') return localDocument(databaseOrCollection.name, pathOrId);
  return localDocument(pathOrId, id);
}

export function serverTimestamp() {
  return timestamp();
}

export async function getDoc(reference) {
  const { name, id } = requireLocalDocument(reference);
  if (demoMode) {
    const item = readData()[name].find((record) => record.id === id);
    return item ? snapshotDocument(item) : { id, exists: () => false, data: () => undefined };
  }
  if (name === 'profiles') {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data ? snapshotDocument(profileFromRow(data)) : { id, exists: () => false, data: () => undefined };
  }
  const { data, error } = await supabase.from('app_records')
    .select('id, data').eq('collection_name', name).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? snapshotDocument({ id: data.id, ...data.data }) : { id, exists: () => false, data: () => undefined };
}

export async function nextQuoteNumber() {
  if (demoMode) {
    let quoteNumber;
    writeData((data) => {
      quoteNumber = reserveLocalQuoteNumber(data);
    });
    return quoteNumber;
  }
  const { data, error } = await supabase.rpc('next_quote_number');
  if (error) throwMissingQuoteNumberFunction(error, 'next_quote_number');
  const quoteNumber = Number(data);
  if (!Number.isSafeInteger(quoteNumber) || quoteNumber < firstQuoteNumber) {
    throw new Error('O sistema retornou um número de orçamento inválido.');
  }
  return quoteNumber;
}

export async function assignQuoteNumber(quoteId) {
  if (!quoteId) throw new Error('Não foi possível identificar o orçamento para numeração.');
  if (demoMode) {
    let quoteNumber;
    writeData((data) => {
      const quote = (data.quotes || []).find((item) => item.id === quoteId);
      if (!quote) throw new Error('Orçamento não encontrado para numeração.');
      const existingNumber = Number(quote.quoteNumber);
      if (Number.isSafeInteger(existingNumber) && existingNumber >= firstQuoteNumber) {
        quoteNumber = existingNumber;
        return;
      }
      quoteNumber = reserveLocalQuoteNumber(data);
      quote.quoteNumber = quoteNumber;
    });
    return quoteNumber;
  }
  const { data, error } = await supabase.rpc('assign_quote_number', { p_quote_id: quoteId });
  if (error) throwMissingQuoteNumberFunction(error, 'assign_quote_number');
  const quoteNumber = Number(data);
  if (!Number.isSafeInteger(quoteNumber) || quoteNumber < firstQuoteNumber) {
    throw new Error('O sistema retornou um número de orçamento inválido.');
  }
  return quoteNumber;
}

export async function addDoc(reference, value) {
  if (reference?.type !== 'collection') throw new Error('Referência local de coleção inválida.');
  const document = localDocument(reference.name);
  if (demoMode) {
    writeData((data) => data[reference.name].push({ ...value, id: document.id }));
    return document;
  }
  if (reference.name === 'profiles') throw new Error('Perfis são provisionados pelo cadastro Firebase Authentication.');
  const { error } = await supabase.from('app_records').insert({
    id: document.id,
    collection_name: reference.name,
    data: withoutId(value),
  });
  if (error) throw error;
  return document;
}

export async function adjustMaterialStock(materialId, quantity, type, reason, actorId, actorName) {
  if (demoMode) {
    writeData((data) => {
      const material = data.materials.find((item) => item.id === materialId);
      if (!material) throw new Error('Material não encontrado.');
      if (!(quantity > 0) || !['in', 'out'].includes(type) || !reason.trim()) {
        throw new Error('Movimentação de material inválida.');
      }
      const nextStock = Number(material.stock || 0) + (type === 'in' ? quantity : -quantity);
      if (nextStock < 0) throw new Error('Saldo de material insuficiente.');
      material.stock = nextStock;
      data.materialMovements.push({
        id: makeId(),
        materialId,
        materialName: material.name,
        type,
        quantity,
        reason: reason.trim(),
        createdAt: timestamp(),
        createdBy: actorId,
        createdByName: actorName || 'Usuário',
      });
    });
    return;
  }
  const { error } = await supabase.rpc('adjust_material_stock', {
    target_material_id: materialId,
    movement_quantity: quantity,
    movement_type: type,
    movement_reason: reason,
  });
  if (error) throw error;
}

export async function updateMaterial(materialId, details, stock, actorId, actorName) {
  if (!Number.isFinite(stock) || stock < 0) throw new Error('Saldo de material inválido.');
  if (demoMode) {
    writeData((data) => {
      const material = data.materials.find((item) => item.id === materialId);
      if (!material) throw new Error('Material não encontrado.');
      const sku = String(details.sku || '').trim();
      if (sku && data.materials.some((item) => item.id !== materialId && String(item.sku || '').trim() === sku)) {
        throw new Error(`O código ${sku} já está associado a outro material.`);
      }
      const previousStock = Number(material.stock) || 0;
      Object.assign(material, details, { sku, stock, updatedAt: timestamp() });
      if (stock !== previousStock) {
        data.materialMovements.push({
          id: makeId(),
          materialId,
          materialName: material.name,
          type: stock > previousStock ? 'in' : 'out',
          quantity: Math.abs(stock - previousStock),
          reason: 'Ajuste manual de saldo pelo cadastro do material',
          createdAt: timestamp(),
          createdBy: actorId,
          createdByName: actorName || 'Usuário',
        });
      }
    });
    return;
  }
  const { error } = await supabase.rpc('update_material', {
    target_material_id: materialId,
    material_patch: details,
    new_stock: stock,
  });
  if (error) throw error;
}

export async function deleteMaterial(materialId) {
  if (demoMode) {
    writeData((data) => {
      if (data.products.some((product) => (product.composition?.materials || [])
        .some((item) => item.materialId === materialId))) {
        throw new Error('Este material está vinculado a um produto acabado.');
      }
      data.materials = data.materials.filter((item) => item.id !== materialId);
      data.materialMovements = data.materialMovements.filter((item) => item.materialId !== materialId);
    });
    return;
  }
  const { error } = await supabase.rpc('delete_material', { target_material_id: materialId });
  if (error) throw error;
}

export async function setDoc(reference, value) {
  const document = requireLocalDocument(reference);
  if (demoMode) {
    writeData((data) => {
      const records = data[document.name];
      const existingIndex = records.findIndex((item) => item.id === document.id);
      const next = { ...value, id: document.id };
      if (existingIndex < 0) records.push(next);
      else records[existingIndex] = next;
    });
    return;
  }
  if (document.name === 'profiles') throw new Error('Perfis são provisionados pelo cadastro Firebase Authentication.');
  const { error } = await supabase.from('app_records').upsert({
    id: document.id,
    collection_name: document.name,
    data: withoutId(value),
  }, { onConflict: 'id' });
  if (error) throw error;
}

export async function updateDoc(reference, value) {
  const document = requireLocalDocument(reference);
  if (demoMode) {
    writeData((data) => {
      const records = data[document.name];
      const existingIndex = records.findIndex((item) => item.id === document.id);
      if (existingIndex < 0) throw new Error('O documento local não foi encontrado.');
      records[existingIndex] = { ...records[existingIndex], ...value };
    });
    return;
  }
  if (document.name === 'profiles') {
    const { error, data } = await supabase.from('profiles')
      .update(profileChangesToRow(value)).eq('id', document.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Perfil não encontrado ou alteração não autorizada.');
    return;
  }
  const { error } = await supabase.rpc('update_app_record', {
    target_collection: document.name,
    target_id: document.id,
    record_patch: withoutId(value),
  });
  if (error) throw error;
}

export async function deleteDoc(reference) {
  const document = requireLocalDocument(reference);
  if (demoMode) {
    writeData((data) => {
      data[document.name] = data[document.name].filter((item) => item.id !== document.id);
    });
    return;
  }
  const { error } = await supabase.from('app_records').delete()
    .eq('collection_name', document.name).eq('id', document.id);
  if (error) throw error;
}

export function onSnapshot(reference, next, error) {
  if (!demoMode) return subscribeSupabase(reference, next, error);
  const notify = () => {
    try {
      const documents = reference.type === 'collection'
        ? (readData()[reference.name] || []).filter((item) => (reference.constraints || []).every((constraint) => {
          const value = item[constraint.fieldPath];
          if (constraint.operator === 'array-contains') return Array.isArray(value) && value.includes(constraint.value);
          if (constraint.operator === '==') return value === constraint.value;
          throw new Error(`Operador local de consulta não suportado: ${constraint.operator}`);
        })).map(snapshotDocument)
        : [readData()[reference.name].find((item) => item.id === reference.id)].filter(Boolean).map(snapshotDocument);
      next({ docs: documents, empty: documents.length === 0, size: documents.length });
    } catch (issue) {
      if (error) error(issue);
      else throw issue;
    }
  };
  const subscriber = { reference, notify };
  subscribers.add(subscriber);
  notify();
  return () => subscribers.delete(subscriber);
}

export function writeBatch(database) {
  const writes = [];
  const batch = {
    set(reference, value) { writes.push({ type: 'set', reference, value }); return batch; },
    async commit() {
      if (demoMode) {
        writeData((data) => applyWrites(data, writes));
        return;
      }
      const payload = writes.map(({ reference, value }) => {
        const document = requireLocalDocument(reference);
        return {
          id: document.id,
          collection_name: document.name,
          data: withoutId(value),
        };
      });
      const { error } = await supabase.rpc('write_app_records', { writes: payload });
      if (error) throw error;
    },
  };
  return batch;
}

export async function runTransaction(database, callback) {
  if (!demoMode) throw new Error('Use uma operação transacional do Supabase para esta alteração.');
  const writes = [];
  const transaction = {
    async get(reference) { return getDoc(reference); },
    update(reference, value) { writes.push({ type: 'update', reference, value }); return transaction; },
    set(reference, value) { writes.push({ type: 'set', reference, value }); return transaction; },
  };
  const result = await callback(transaction);
  writeData((data) => applyWrites(data, writes));
  return result;
}

function withoutId(value) {
  const { id, ...data } = value || {};
  return data;
}

function profileFromRow(row) {
  return {
    id: row.id,
    name: row.name || '',
    email: row.email || '',
    role: row.role || 'pending',
    permissions: Array.isArray(row.permissions) ? row.permissions : [],
    active: row.active === true,
    whatsappPhone: row.whatsapp_phone || '',
    whatsappOptIn: row.whatsapp_opt_in === true,
    createdAt: row.created_at,
  };
}

function profileChangesToRow(value) {
  const row = {};
  if ('name' in value) row.name = value.name;
  if ('email' in value) row.email = value.email;
  if ('role' in value) row.role = value.role;
  if ('permissions' in value) row.permissions = value.permissions;
  if ('active' in value) row.active = value.active;
  if ('whatsappPhone' in value) row.whatsapp_phone = value.whatsappPhone;
  if ('whatsappOptIn' in value) row.whatsapp_opt_in = value.whatsappOptIn;
  if ('createdAt' in value) row.created_at = value.createdAt;
  return row;
}

function createSupabaseSnapshot(records) {
  const docs = records.map((record) => snapshotDocument(record));
  return { docs, empty: docs.length === 0, size: docs.length };
}

function recordMatchesConstraints(record, constraints = []) {
  return constraints.every(({ fieldPath, operator, value }) => {
    const field = record[fieldPath];
    if (operator === 'array-contains') return Array.isArray(field) && field.includes(value);
    if (operator === '==') return field === value;
    throw new Error(`Operador de consulta não suportado: ${operator}`);
  });
}

async function loadSupabaseCollection(reference) {
  if (reference.name === 'profiles') {
    const { data, error } = await supabase.from('profiles').select('*');
    if (error) throw error;
    return (data || []).map(profileFromRow).filter((record) => recordMatchesConstraints(record, reference.constraints));
  }
  const { data, error } = await supabase.from('app_records')
    .select('id, data').eq('collection_name', reference.name);
  if (error) throw error;
  return (data || []).map((row) => ({ id: row.id, ...(row.data || {}) }))
    .filter((record) => recordMatchesConstraints(record, reference.constraints));
}

function subscribeSupabase(reference, next, error) {
  let closed = false;
  const notify = async () => {
    try {
      let records;
      if (reference.type === 'collection') records = await loadSupabaseCollection(reference);
      else {
        const document = await getDoc(reference);
        records = document.exists() ? [{ id: document.id, ...document.data() }] : [];
      }
      if (!closed) next(createSupabaseSnapshot(records));
    } catch (issue) {
      if (!closed) error?.(issue);
    }
  };

  void notify();
  const table = reference.name === 'profiles' ? 'profiles' : 'app_records';
  const channel = realtimeSupabase.channel(`data:${table}:${reference.name}:${makeId()}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table,
      ...(table === 'app_records' ? { filter: `collection_name=eq.${reference.name}` } : {}),
    }, () => { void notify(); })
    .subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        void realtimeSupabase.removeChannel(channel);
      }
    });

  return () => {
    closed = true;
    void realtimeSupabase.removeChannel(channel);
  };
}

export async function listProfiles() {
  if (demoMode) return readData().profiles;
  const { data, error } = await supabase.rpc('list_profiles');
  if (error) throw error;
  return (data || []).map(profileFromRow);
}

const userModuleCodes = new Set(['precificacao', 'dre_custos', 'diagnostico']);

export async function listUserModules(userId) {
  if (!userId) throw new Error('Não foi possível identificar o usuário para carregar os módulos.');
  if (!supabase) throw new Error('O serviço Supabase não está configurado para carregar os módulos.');
  const { data, error } = await supabase.from('usuario_modulos')
    .select('modulo_codigo')
    .eq('user_id', userId)
    .eq('ativo', true)
    .order('modulo_codigo');
  if (error) throw error;
  return (data || []).map((row) => row.modulo_codigo);
}

export async function createModuleAccessRequest(userId, moduleCode, message = '') {
  if (!userId) throw new Error('Entre no sistema para solicitar acesso a um módulo.');
  if (!userModuleCodes.has(moduleCode)) throw new Error('O módulo solicitado não é válido.');
  const requestMessage = String(message || '').trim();
  if (requestMessage.length > 500) throw new Error('A mensagem deve ter no máximo 500 caracteres.');
  if (!supabase) throw new Error('O serviço Supabase não está configurado para registrar solicitações.');

  const { data, error } = await supabase.from('solicitacoes_modulos')
    .insert({ user_id: userId, modulo_codigo: moduleCode, mensagem: requestMessage })
    .select('id, user_id, modulo_codigo, mensagem, status, created_at')
    .single();
  if (error?.code === '23505') {
    throw new Error('Já existe uma solicitação pendente para este módulo.');
  }
  if (error) throw error;
  return data;
}

const clientColumns = [
  'cnpj', 'razao_social', 'nome_fantasia', 'logradouro', 'numero', 'complemento',
  'bairro', 'municipio', 'uf', 'cep', 'email', 'telefone', 'particularidades',
];

export async function listClients(userId) {
  if (!userId) throw new Error('Não foi possível identificar o usuário autenticado para carregar clientes.');
  if (demoMode) {
    return readData().clientes
      .filter((client) => client.user_id === userId)
      .sort((left, right) => left.razao_social.localeCompare(right.razao_social, 'pt-BR'));
  }
  const { data, error } = await supabase.from('clientes')
    .select('*')
    .eq('user_id', userId)
    .order('razao_social', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveClient(client, userId, clientId = '') {
  if (!userId) throw new Error('Não foi possível identificar o usuário autenticado para salvar o cliente.');
  const values = Object.fromEntries(clientColumns.map((column) => [
    column,
    column === 'particularidades'
      ? String(client[column] || '').trim() || null
      : String(client[column] || '').trim(),
  ]));
  if (!values.cnpj || !values.razao_social) {
    throw new Error('Informe o CNPJ e a razão social do cliente.');
  }
  if (values.uf) values.uf = values.uf.toUpperCase();

  if (demoMode) {
    let savedClient;
    writeData((data) => {
      if (clientId) {
        const index = data.clientes.findIndex((item) => item.id === clientId && item.user_id === userId);
        if (index < 0) throw new Error('Cliente não encontrado ou não pertence ao usuário atual.');
        savedClient = { ...data.clientes[index], ...values };
        data.clientes[index] = savedClient;
      } else {
        savedClient = {
          id: makeId(),
          user_id: userId,
          ...values,
          created_at: timestamp(),
        };
        data.clientes.push(savedClient);
      }
    });
    return savedClient;
  }

  const request = clientId
    ? supabase.from('clientes').update(values).eq('id', clientId).eq('user_id', userId).select().maybeSingle()
    : supabase.from('clientes').insert({ ...values, user_id: userId }).select().single();
  const { data, error } = await request;
  if (error) throw error;
  if (!data) throw new Error('Cliente não encontrado ou não pertence ao usuário atual.');
  return data;
}

export async function deleteClient(clientId, userId) {
  if (!clientId || !userId) throw new Error('Não foi possível identificar o cliente e o usuário para excluir.');
  if (demoMode) {
    let deleted = false;
    writeData((data) => {
      const currentLength = data.clientes.length;
      data.clientes = data.clientes.filter((client) => client.id !== clientId || client.user_id !== userId);
      deleted = data.clientes.length !== currentLength;
    });
    if (!deleted) throw new Error('Cliente não encontrado ou não pertence ao usuário atual.');
    return;
  }
  const { data, error } = await supabase.from('clientes')
    .delete()
    .eq('id', clientId)
    .eq('user_id', userId)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Cliente não encontrado ou não pertence ao usuário atual.');
}

const defaultRateioParameters = { productiveHours: 352, monthlyRevenue: 60000, method: 'hour' };

function indirectExpenseFromRow(row) {
  return {
    id: row.id,
    user_id: row.user_id,
    name: row.descricao,
    description: row.descricao,
    category: row.categoria,
    origin: row.origem,
    amount: Number(row.valor_mensal) || 0,
    includedInAllocation: row.incluir_rateio === true,
    createdAt: row.created_at,
  };
}

function rateioParametersFromRow(row, userId) {
  return row ? {
    user_id: row.user_id,
    productiveHours: Number(row.horas_produtivas_mes),
    monthlyRevenue: Number(row.faturamento_medio_mensal),
    method: row.metodo_rateio_padrao,
  } : { user_id: userId, ...defaultRateioParameters };
}

async function loadRateioData(userId) {
  if (!userId) throw new Error('Não foi possível identificar o usuário para carregar o rateio.');
  if (demoMode) {
    const data = readData();
    const legacyExpenseOwner = userId === demoAdmin.uid;
    const expenses = data.expenses
      .filter((expense) => expense.user_id === userId || (legacyExpenseOwner && !expense.user_id))
      .map((expense) => ({
        ...expense,
        description: expense.description || expense.name || '',
        category: expense.category || 'Administrativo',
        origin: expense.origin || 'manual',
        amount: Number(expense.amount) || 0,
        includedInAllocation: expense.includedInAllocation === true,
      }));
    const parameters = data.rateioParameters.find((item) => item.user_id === userId);
    return { expenses, parameters: parameters || { user_id: userId, ...defaultRateioParameters } };
  }

  const [expenseResult, parametersResult] = await Promise.all([
    supabase.from('despesas_indiretas').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
    supabase.from('parametros_rateio').select('*').eq('user_id', userId).maybeSingle(),
  ]);
  if (expenseResult.error) throw expenseResult.error;
  if (parametersResult.error) throw parametersResult.error;
  return {
    expenses: (expenseResult.data || []).map(indirectExpenseFromRow),
    parameters: rateioParametersFromRow(parametersResult.data, userId),
  };
}

export function subscribeRateioData(userId, onUpdate, onError) {
  if (!userId) throw new Error('Não foi possível identificar o usuário para acompanhar o rateio.');
  let closed = false;
  const notify = async () => {
    try {
      const current = await loadRateioData(userId);
      if (!closed) onUpdate(current);
    } catch (issue) {
      if (!closed) onError?.(issue);
    }
  };
  void notify();

  if (demoMode) {
    const subscriber = { notify: () => { void notify(); } };
    subscribers.add(subscriber);
    return () => {
      closed = true;
      subscribers.delete(subscriber);
    };
  }

  if (!realtimeSupabase) return () => { closed = true; };
  const channel = realtimeSupabase.channel(`rateio:${userId}:${makeId()}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'despesas_indiretas',
      filter: `user_id=eq.${userId}`,
    }, () => { void notify(); })
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'parametros_rateio',
      filter: `user_id=eq.${userId}`,
    }, () => { void notify(); })
    .subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onError?.(new Error(`A sincronização do rateio falhou: ${status}.`));
        void realtimeSupabase.removeChannel(channel);
      }
    });
  return () => {
    closed = true;
    void realtimeSupabase.removeChannel(channel);
  };
}

export async function saveIndirectExpense(expense, userId, expenseId = '') {
  if (!userId) throw new Error('Não foi possível identificar o usuário para salvar a despesa.');
  const description = String(expense.description || expense.name || '').trim();
  const category = String(expense.category || 'Administrativo').trim();
  const amount = Number(expense.amount);
  if (!description || !category || !Number.isFinite(amount) || amount < 0) {
    throw new Error('Informe uma descrição, uma categoria e um valor mensal válido.');
  }
  const includedInAllocation = expense.includedInAllocation === true;
  if (demoMode) {
    let savedExpense;
    writeData((data) => {
      if (!Array.isArray(data.expenses)) data.expenses = [];
      if (expenseId) {
        const index = data.expenses.findIndex((item) => item.id === expenseId && item.user_id === userId);
        if (index < 0) throw new Error('Despesa não encontrada ou não pertence ao usuário atual.');
        savedExpense = {
          ...data.expenses[index],
          name: description,
          description,
          category,
          origin: 'manual',
          amount,
          includedInAllocation,
          updatedAt: timestamp(),
        };
        data.expenses[index] = savedExpense;
      } else {
        savedExpense = {
          id: makeId(),
          user_id: userId,
          name: description,
          description,
          category,
          origin: 'manual',
          amount,
          includedInAllocation,
          createdAt: timestamp(),
        };
        data.expenses.push(savedExpense);
      }
    });
    return savedExpense;
  }

  const values = {
    user_id: userId,
    descricao: description,
    categoria: category,
    origem: 'manual',
    valor_mensal: amount,
    incluir_rateio: includedInAllocation,
    updated_at: timestamp(),
  };
  const request = expenseId
    ? supabase.from('despesas_indiretas').update(values).eq('id', expenseId).eq('user_id', userId).select().maybeSingle()
    : supabase.from('despesas_indiretas').insert(values).select().single();
  const { data, error } = await request;
  if (error) throw error;
  if (!data) throw new Error('Despesa não encontrada ou não pertence ao usuário atual.');
  return indirectExpenseFromRow(data);
}

export async function deleteIndirectExpense(expenseId, userId) {
  if (!expenseId || !userId) throw new Error('Não foi possível identificar a despesa e o usuário para excluir.');
  if (demoMode) {
    let deleted = false;
    writeData((data) => {
      const previousLength = data.expenses.length;
      data.expenses = data.expenses.filter((item) => item.id !== expenseId || item.user_id !== userId);
      deleted = previousLength !== data.expenses.length;
    });
    if (!deleted) throw new Error('Despesa não encontrada ou não pertence ao usuário atual.');
    return;
  }
  const { data, error } = await supabase.from('despesas_indiretas')
    .delete().eq('id', expenseId).eq('user_id', userId).select('id').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Despesa não encontrada ou não pertence ao usuário atual.');
}

export async function saveRateioParameters(parameters, userId) {
  if (!userId) throw new Error('Não foi possível identificar o usuário para salvar os parâmetros.');
  const productiveHours = Number(parameters.productiveHours);
  const monthlyRevenue = Number(parameters.monthlyRevenue);
  const method = parameters.method;
  if (!Number.isFinite(productiveHours) || productiveHours <= 0
    || !Number.isFinite(monthlyRevenue) || monthlyRevenue < 0
    || !['hour', 'percentage'].includes(method)) {
    throw new Error('Informe horas produtivas maiores que zero, faturamento não negativo e um método de rateio válido.');
  }
  const saved = { user_id: userId, productiveHours, monthlyRevenue, method };
  if (demoMode) {
    writeData((data) => {
      const index = data.rateioParameters.findIndex((item) => item.user_id === userId);
      if (index < 0) data.rateioParameters.push(saved);
      else data.rateioParameters[index] = saved;
    });
    return saved;
  }
  const { data, error } = await supabase.from('parametros_rateio').upsert({
    user_id: userId,
    horas_produtivas_mes: productiveHours,
    faturamento_medio_mensal: monthlyRevenue,
    metodo_rateio_padrao: method,
    updated_at: timestamp(),
  }, { onConflict: 'user_id' }).select().single();
  if (error) throw error;
  return rateioParametersFromRow(data, userId);
}

export async function ensureFirebaseProfile(user, { name, whatsappPhone, whatsappOptIn } = {}) {
  if (!user?.uid) throw new Error('Não foi possível identificar o usuário autenticado.');
  const { error } = await supabase.rpc('ensure_profile', {
    p_name: name ?? user.displayName ?? '',
    p_whatsapp_phone: whatsappPhone ?? '',
    p_whatsapp_opt_in: whatsappOptIn ?? false,
  });
  if (error) throw error;
}

export async function listChatContacts() {
  if (demoMode) return [];
  const { data, error } = await supabase.rpc('list_chat_contacts');
  if (error) throw error;
  return (data || []).map((contact) => ({ id: contact.id, name: contact.name }));
}

export async function listChatConversations(userId) {
  if (demoMode) {
    return readData().chatConversations
      .filter((conversation) => conversation.participants?.includes(userId));
  }
  const { data, error } = await supabase.from('app_records')
    .select('id, data')
    .eq('collection_name', 'chatConversations')
    .contains('data->participants', JSON.stringify([userId]));
  if (error) throw error;
  return (data || []).map((row) => ({ id: row.id, ...(row.data || {}) }));
}

export async function listChatMessages(conversationId) {
  if (demoMode) {
    return readData().chatMessages
      .filter((message) => message.conversationId === conversationId);
  }
  const { data, error } = await supabase.from('app_records')
    .select('id, data')
    .eq('collection_name', 'chatMessages')
    .eq('data->>conversationId', conversationId);
  if (error) throw error;
  return (data || []).map((row) => ({ id: row.id, ...(row.data || {}) }));
}

export async function listHistoryActors(ids) {
  if (demoMode || !ids.length) return {};
  const names = {};
  for (let index = 0; index < ids.length; index += 200) {
    const { data, error } = await supabase.rpc('list_history_actors', {
      actor_ids: ids.slice(index, index + 200),
    });
    if (error) throw error;
    for (const person of data || []) names[person.id] = person.name;
  }
  return names;
}

export async function adjustProductStock({ productId, delta, type, reason, userId, actorName }) {
  if (demoMode) {
    return runTransaction(db, async (transaction) => {
      const productRef = doc(db, 'products', productId);
      const snapshot = await transaction.get(productRef);
      if (!snapshot.exists() || Number(snapshot.data().stock) + delta < 0) {
        throw new Error('Estoque insuficiente ou produto não encontrado.');
      }
      transaction.update(productRef, { stock: Number(snapshot.data().stock) + delta });
      transaction.set(doc(collection(db, 'stockMovements')), {
        productId,
        productName: snapshot.data().name,
        type,
        quantity: Math.abs(delta),
        reason,
        createdAt: serverTimestamp(),
        createdBy: userId,
        createdByName: actorName,
      });
    });
  }
  const { error } = await supabase.rpc('adjust_product_stock', {
    product_id: productId,
    quantity_delta: delta,
    movement_type: type,
    movement_reason: reason,
  });
  if (error) throw error;
}

export async function importStockBatch(groups, fileName, userId, actorName) {
  const changes = groups.map((group) => ({
    productId: group.product.id,
    quantity: group.quantity,
    movementId: doc(collection(db, 'stockMovements')).id,
    reason: `Importação · ${fileName.slice(0, 100)} (${group.lineCount} ${group.lineCount === 1 ? 'linha' : 'linhas'})`,
  }));
  if (demoMode) {
    return runTransaction(db, async (transaction) => {
      const currentProducts = [];
      for (const group of groups) {
        const reference = doc(db, 'products', group.product.id);
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) throw new Error(`O produto "${group.product.name}" não existe mais.`);
        const stock = snapshot.data().stock;
        if (!Number.isSafeInteger(stock) || stock < 0 || !Number.isSafeInteger(stock + group.quantity)) {
          throw new Error(`O saldo do produto "${group.product.name}" não permite esta importação.`);
        }
        currentProducts.push({ reference, stock });
      }
      groups.forEach((group, index) => {
        transaction.update(currentProducts[index].reference, { stock: currentProducts[index].stock + group.quantity });
        transaction.set(doc(db, 'stockMovements', changes[index].movementId), {
          productId: group.product.id,
          productName: group.product.name,
          type: 'in',
          quantity: group.quantity,
          reason: changes[index].reason,
          createdAt: serverTimestamp(),
          createdBy: userId,
          createdByName: actorName,
        });
      });
    });
  }
  const { error } = await supabase.rpc('import_stock_batch', { p_changes: changes });
  if (error) throw error;
}

export async function listStockReportProducts() {
  if (demoMode) return readData().stockReportProducts;
  const { data, error } = await supabase.from('app_records')
    .select('id, data').eq('collection_name', 'stockReportProducts');
  if (error) throw error;
  return (data || []).map((row) => ({ id: row.id, ...(row.data || {}) }));
}

export async function deleteStockReportProduct(code) {
  const productCode = String(code || '').trim();
  if (!productCode || productCode.length > 100) throw new Error('Código do produto importado inválido.');
  if (demoMode) {
    writeData((data) => {
      const productIndex = data.stockReportProducts.findIndex((item) => item.code === productCode);
      if (productIndex < 0) throw new Error('Produto importado não encontrado.');
      data.stockReportProducts.splice(productIndex, 1);
      data.stockReportMovements = data.stockReportMovements
        .filter((item) => item.productCode !== productCode);
    });
    return;
  }
  const { error } = await supabase.rpc('delete_stock_report_product', {
    target_code: productCode,
  });
  if (error) throw error;
}

export async function importStockReportBatch(products, movements, actorId, actorName) {
  if (products.length > 500 || movements.length > 500 || (!products.length && !movements.length)) {
    throw new Error('O lote do relatório deve conter até 500 produtos e 500 movimentações.');
  }
  for (const product of products) {
    if (!Number.isFinite(Number(product.finalBalance)) || Number(product.finalBalance) < 0) {
      throw new Error(`Saldo final inválido para o material ${product.code || '(sem código)'}.`);
    }
    if (product.lastUnitCost != null
      && (!Number.isFinite(Number(product.lastUnitCost)) || Number(product.lastUnitCost) < 0)) {
      throw new Error(`Custo unitário inválido para o material ${product.code || '(sem código)'}.`);
    }
  }
  if (demoMode) {
    writeData((data) => {
      for (const product of products) {
        const index = data.stockReportProducts.findIndex((item) => item.code === product.code);
        const next = { ...product, id: `erp-stock-product-${product.code}` };
        if (index < 0) data.stockReportProducts.push(next);
        else data.stockReportProducts[index] = next;

        const matchingMaterials = data.materials.filter((item) => String(item.sku || '').trim() === product.code);
        if (matchingMaterials.length > 1) {
          throw new Error(`O código ${product.code} está associado a mais de um material.`);
        }
        const material = matchingMaterials[0];
        const materialName = String(product.description || '').trim() || product.code;
        const stock = Number(product.finalBalance);
        const unitCost = product.lastUnitCost == null
          ? Number(material?.unitCost) || 0
          : Number(product.lastUnitCost);
        let materialId;
        if (material) {
          materialId = material.id;
          material.name = materialName;
          material.stock = stock;
          material.unitCost = unitCost;
          material.updatedAt = timestamp();
        } else {
          materialId = makeId();
          data.materials.push({
            id: materialId,
            name: materialName,
            sku: product.code,
            category: 'raw',
            stock,
            minimumStock: 0,
            unit: 'un',
            supplier: '',
            unitCost,
            active: true,
            createdAt: timestamp(),
          });
        }

        const importKey = JSON.stringify([
          product.code,
          product.lastEntryDate || '',
          stock,
          product.lastUnitCost == null ? null : Number(product.lastUnitCost),
        ]);
        const movementIndex = data.materialMovements.findIndex((item) => item.importKey === importKey);
        const existingMovement = movementIndex < 0 ? null : data.materialMovements[movementIndex];
        const movement = {
          id: existingMovement?.id || makeId(),
          materialId,
          materialName,
          type: 'import',
          quantity: stock,
          importKey,
          reason: 'Importação Êxitho — saldo consolidado',
          createdAt: existingMovement?.createdAt || timestamp(),
          createdBy: existingMovement?.createdBy || actorId || 'Usuário',
          createdByName: existingMovement?.createdByName || actorName || 'Usuário',
        };
        if (movementIndex < 0) data.materialMovements.push(movement);
        else data.materialMovements[movementIndex] = movement;
      }
      for (const movement of movements) {
        const key = JSON.stringify([
          movement.productCode,
          movement.date,
          movement.document,
          movement.purpose,
          movement.entryQuantity,
          movement.exitQuantity,
        ]);
        const index = data.stockReportMovements.findIndex((item) => item.deduplicationKey === key);
        const next = { ...movement, id: `erp-stock-movement-${index < 0 ? data.stockReportMovements.length : index}`, deduplicationKey: key };
        if (index < 0) data.stockReportMovements.push(next);
        else data.stockReportMovements[index] = next;
      }
    });
    return;
  }
  const { error } = await supabase.rpc('import_stock_report_batch', {
    p_products: products,
    p_movements: movements,
  });
  if (error) throw error;
}

export async function finalizeQuoteSale(quote, justification, userId, actorName) {
  if (demoMode) {
    return runTransaction(db, async (transaction) => {
      const quoteRef = doc(db, 'quotes', quote.id);
      const quoteSnapshot = await transaction.get(quoteRef);
      if (!quoteSnapshot.exists()) {
        throw new Error('Orçamento não encontrado.');
      }
      const currentQuote = quoteSnapshot.data();
      if (currentQuote.status === 'effective') {
        return { quote: currentQuote, alreadyFinalized: true };
      }
      if (currentQuote.status !== 'approved') {
        throw new Error('Aprove o orçamento antes de registrar a venda.');
      }
      if (isQuoteExpired(currentQuote)) {
        throw new Error('O orçamento venceu e não pode ser registrado como venda.');
      }
      const items = Array.isArray(currentQuote.items) && currentQuote.items.length
        ? currentQuote.items
        : [currentQuote];
      const quantities = new Map();
      for (const item of items) {
        const quantity = Number(item.quantity);
        const unitPrice = Number(item.unitPrice);
        const unitCost = Number(item.unitCost);
        if (!item.productId || !Number.isInteger(quantity) || quantity <= 0
          || !Number.isFinite(unitPrice) || unitPrice < 0
          || !Number.isFinite(unitCost) || unitCost < 0) {
          throw new Error('Os valores de um ou mais itens do orçamento são inválidos.');
        }
        if (unitPrice < unitCost && String(justification || '').trim().length < 10) {
          throw new Error('Justificativa obrigatória: informe pelo menos 10 caracteres para liberar esta venda.');
        }
        quantities.set(item.productId, (quantities.get(item.productId) || 0) + quantity);
      }

      const productSnapshots = new Map();
      await Promise.all(Array.from(quantities.keys()).map(async (productId) => {
        const snapshot = await transaction.get(doc(db, 'products', productId));
        const stock = Number(snapshot.data()?.stock);
        if (!snapshot.exists() || !Number.isFinite(stock) || stock < quantities.get(productId)) {
          throw new Error('Estoque insuficiente para concluir este orçamento.');
        }
        productSnapshots.set(productId, snapshot);
      }));

      const createdAt = serverTimestamp();
      for (const [productId, quantity] of quantities) {
        const productRef = doc(db, 'products', productId);
        const productSnapshot = productSnapshots.get(productId);
        transaction.update(productRef, { stock: Number(productSnapshot.data().stock) - quantity });
      }

      const saleIds = [];
      items.forEach((item, index) => {
        const saleRef = doc(collection(db, 'sales'));
        const movementRef = doc(collection(db, 'stockMovements'));
        const quantity = Number(item.quantity);
        const saleTotal = Number(item.total ?? (quantity * Number(item.unitPrice)));
        saleIds.push(saleRef.id);
        transaction.set(saleRef, {
          quoteId: quote.id,
          quoteItemIndex: index,
          customer: currentQuote.customer,
          productId: item.productId,
          productName: item.productName || '',
          description: item.description || '',
          quantity,
          unitCost: Number(item.unitCost),
          unitPrice: Number(item.unitPrice),
          total: saleTotal,
          discountPercent: Number(item.discountPercent ?? currentQuote.discountPercent) || 0,
          discountAmount: Number(item.discountAmount) || 0,
          paymentMethod: currentQuote.paymentMethod || '',
          paymentTerms: currentQuote.paymentTerms || '',
          justification: justification?.trim() || '',
          createdBy: userId,
          createdByName: actorName,
          createdAt,
        });
        transaction.set(movementRef, {
          productId: item.productId,
          productName: item.productName || '',
          type: 'sale',
          quantity,
          reason: 'Venda realizada',
          createdAt,
          createdBy: userId,
          createdByName: actorName,
        });
      });
      const finalizedQuote = {
        ...currentQuote,
        status: 'effective',
        soldAt: createdAt,
        saleId: saleIds[0],
        saleIds,
      };
      transaction.update(quoteRef, finalizedQuote);
      return { quote: finalizedQuote, alreadyFinalized: false };
    });
  }
  const current = await getDoc(doc(db, 'quotes', quote.id));
  if (!current.exists()) throw new Error('Orçamento não encontrado.');
  if (current.data().status === 'effective') {
    return { quote: current.data(), alreadyFinalized: true };
  }
  if (current.data().status !== 'approved') {
    throw new Error('Aprove o orçamento antes de registrar a venda.');
  }
  const { error } = await supabase.rpc('finalize_quote', {
    quote_id: quote.id,
    below_cost_justification: justification?.trim() || '',
  });
  if (error?.code === 'P0002') {
    const latest = await getDoc(doc(db, 'quotes', quote.id));
    if (latest.exists()) {
      const latestQuote = latest.data();
      if (latestQuote.status === 'effective') {
        return { quote: latestQuote, alreadyFinalized: true };
      }
      if (latestQuote.status === 'approved') {
        throw new Error('O orçamento está aprovado no banco, mas a função de registro não reconheceu esse status. Confirme se a migration de correção foi aplicada ao mesmo projeto Supabase usado pelo app.');
      }
    }
  }
  if (error) throw error;
  const finalized = await getDoc(doc(db, 'quotes', quote.id));
  if (!finalized.exists() || finalized.data().status !== 'effective') {
    throw new Error('A venda foi processada, mas o orçamento não foi atualizado. Verifique o status antes de tentar novamente.');
  }
  return { quote: finalized.data(), alreadyFinalized: false };
}

export async function registerSaleInvoice(saleId, accessKey, invoiceNumber, userId, actorName) {
  if (!isValidInvoiceAccessKey(accessKey)) {
    throw new Error('A chave de acesso da NF-e deve conter exatamente 44 dígitos numéricos.');
  }
  if (!isInvoiceNumberProvided(String(invoiceNumber || ''))) {
    throw new Error('Informe o número da nota fiscal.');
  }
  if (demoMode) {
    const snapshot = await getDoc(doc(db, 'sales', saleId));
    if (!snapshot.exists()) throw new Error('Venda não encontrada.');
    const sale = { id: snapshot.id, ...snapshot.data() };
    if (sale.quoteExceptionallyCancelled) {
      throw new Error('O orçamento teve um cancelamento excepcional; não é possível validar a NF.');
    }
    if (isSaleInvoiceValidated(sale) || isSaleInvoiceCancelled(sale)) {
      throw new Error('Esta venda já possui uma NF validada ou cancelada.');
    }
    await updateDoc(doc(db, 'sales', saleId), {
      invoiceAccessKey: accessKey,
      invoiceNumber: String(invoiceNumber).trim(),
      invoiceValidatedAt: serverTimestamp(),
      invoiceValidatedBy: userId,
      invoiceValidatedByName: actorName,
    });
    return;
  }
  const { error } = await supabase.rpc('register_sale_invoice', {
    p_sale_id: saleId,
    p_access_key: accessKey,
    p_invoice_number: String(invoiceNumber).trim(),
  });
  if (error) throw error;
}

export async function cancelSaleInvoice(saleId, accessKey, invoiceNumber, userId, actorName) {
  if (!isValidInvoiceAccessKey(accessKey)) {
    throw new Error('A chave de acesso da NF de cancelamento deve conter exatamente 44 dígitos numéricos.');
  }
  if (!isInvoiceNumberProvided(String(invoiceNumber || ''))) {
    throw new Error('Informe o número da NF de cancelamento.');
  }
  if (demoMode) {
    const snapshot = await getDoc(doc(db, 'sales', saleId));
    if (!snapshot.exists()) throw new Error('Venda não encontrada.');
    const sale = { id: snapshot.id, ...snapshot.data() };
    if (!isSaleInvoiceValidated(sale)) {
      throw new Error('Somente uma NF validada pode ser cancelada.');
    }
    if (isSaleInvoiceCancelled(sale)) {
      throw new Error('Esta NF já foi cancelada.');
    }
    await updateDoc(doc(db, 'sales', saleId), {
      invoiceCancellationAccessKey: accessKey,
      invoiceCancellationNumber: String(invoiceNumber).trim(),
      invoiceCancelledAt: serverTimestamp(),
      invoiceCancelledBy: userId,
      invoiceCancelledByName: actorName,
    });
    return;
  }
  const { error } = await supabase.rpc('cancel_sale_invoice', {
    p_sale_id: saleId,
    p_access_key: accessKey,
    p_invoice_number: String(invoiceNumber).trim(),
  });
  if (error) throw error;
}

export async function approveQuote(quote, userId, actorName) {
  if (demoMode) {
    if (quote.status !== 'pending') throw new Error('Somente orçamentos pendentes podem ser aprovados.');
    if (isQuoteExpired(quote)) throw new Error('O orçamento venceu e não pode ser aprovado.');
    const approvedAt = serverTimestamp();
    await updateDoc(doc(db, 'quotes', quote.id), {
      status: 'approved',
      approvedAt,
      approvedBy: userId,
      approvedByName: actorName,
    });
    return {
      quote: { ...quote, status: 'approved', approvedAt, approvedBy: userId, approvedByName: actorName },
      alreadyApproved: false,
    };
  }
  const { error } = await supabase.rpc('approve_quote', { p_quote_id: quote.id });
  if (error?.code === 'P0002') {
    const current = await getDoc(doc(db, 'quotes', quote.id));
    if (current.exists() && current.data().status === 'approved') {
      return { quote: current.data(), alreadyApproved: true };
    }
  }
  if (error) throw error;
  const approved = await getDoc(doc(db, 'quotes', quote.id));
  if (!approved.exists() || approved.data().status !== 'approved') {
    throw new Error('A aprovação não foi confirmada no orçamento. Atualize a tela antes de tentar novamente.');
  }
  return {
    quote: approved.data(),
    alreadyApproved: false,
  };
}

export async function rejectQuote(quote, userId, actorName) {
  if (demoMode) {
    if (quote.status !== 'pending') throw new Error('Somente orçamentos pendentes podem ser recusados.');
    await updateDoc(doc(db, 'quotes', quote.id), {
      status: 'rejected',
      rejectedAt: serverTimestamp(),
      rejectedBy: userId,
      rejectedByName: actorName,
    });
    return;
  }
  const { error } = await supabase.rpc('reject_quote', { p_quote_id: quote.id });
  if (error) throw error;
}

export async function deleteRejectedQuote(quoteId) {
  if (demoMode) {
    const snapshot = await getDoc(doc(db, 'quotes', quoteId));
    if (!snapshot.exists() || snapshot.data().status !== 'rejected') {
      throw new Error('Somente orçamentos recusados podem ser excluídos.');
    }
    await deleteDoc(doc(db, 'quotes', quoteId));
    return;
  }
  const { error } = await supabase.rpc('delete_rejected_quote', { p_quote_id: quoteId });
  if (error) throw error;
}

export async function cancelQuoteOutOfTerm(quote, justification, userId, actorName) {
  const cleanReason = String(justification || '').trim();
  if (!quote?.id) throw new Error('Orçamento não encontrado.');
  if (cleanReason.length < 10) {
    throw new Error('Informe uma justificativa com pelo menos 10 caracteres para o cancelamento fora do prazo.');
  }
  if (!isQuoteExpired(quote)) {
    throw new Error('Este orçamento ainda está dentro do prazo de validade.');
  }
  if (quote.outOfTermCancelled) {
    throw new Error('Este orçamento já foi cancelado fora do prazo.');
  }
  if (!['approved', 'effective'].includes(quote.status)) {
    throw new Error('Somente orçamentos aprovados ou com venda registrada podem ser cancelados fora do prazo.');
  }

  if (demoMode) {
    const cancelledAt = serverTimestamp();
    writeData((data) => {
      const quoteIndex = (data.quotes || []).findIndex((item) => item.id === quote.id);
      if (quoteIndex < 0) throw new Error('Orçamento não encontrado na demonstração.');
      const currentQuote = data.quotes[quoteIndex];
      data.quotes[quoteIndex] = {
        ...currentQuote,
        outOfTermCancelled: true,
        outOfTermCancelReason: cleanReason,
        outOfTermCancelledAt: cancelledAt,
        outOfTermCancelledBy: userId,
        outOfTermCancelledByName: actorName,
      };

      (data.sales || []).forEach((sale, index) => {
        if (sale.id === currentQuote.saleId || sale.quoteId === currentQuote.id) {
          data.sales[index] = {
            ...sale,
            quoteOutOfTermCancelled: true,
            quoteOutOfTermCancelReason: cleanReason,
            quoteOutOfTermCancelledAt: cancelledAt,
          };
        }
      });
    });
    return;
  }

  const { error } = await supabase.rpc('cancel_quote_out_of_term', {
    p_quote_id: quote.id,
    p_justification: cleanReason,
  });
  if (error) throw error;
}

export async function cancelQuoteExceptionally(quote, justification, userId, actorName) {
  const cleanReason = String(justification || '').trim();
  if (!quote?.id) throw new Error('Orçamento não encontrado.');
  if (cleanReason.length < 10) {
    throw new Error('Informe uma justificativa com pelo menos 10 caracteres para o cancelamento excepcional.');
  }
  if (quote.exceptionalCancelled || quote.status === 'exceptionally_cancelled') {
    return { quote: { ...quote, exceptionalCancelled: true }, alreadyCancelled: true };
  }
  if (quote.outOfTermCancelled) {
    throw new Error('Este orçamento já foi cancelado fora do prazo.');
  }
  if (!['approved', 'effective'].includes(quote.status)) {
    throw new Error('Somente orçamentos aprovados ou com venda registrada podem ser cancelados excepcionalmente.');
  }

  if (demoMode) {
    const cancelledAt = serverTimestamp();
    let cancellation;
    writeData((data) => {
      const quoteIndex = (data.quotes || []).findIndex((item) => item.id === quote.id);
      if (quoteIndex < 0) throw new Error('Orçamento não encontrado na demonstração.');
      const currentQuote = data.quotes[quoteIndex];
      if (currentQuote.exceptionalCancelled || currentQuote.status === 'exceptionally_cancelled') {
        cancellation = {
          quote: { ...currentQuote, exceptionalCancelled: true },
          alreadyCancelled: true,
        };
        return;
      }
      if (currentQuote.outOfTermCancelled) {
        throw new Error('Este orçamento já foi cancelado fora do prazo.');
      }
      if (!['approved', 'effective'].includes(currentQuote.status)) {
        throw new Error('Somente orçamentos aprovados ou com venda registrada podem ser cancelados excepcionalmente.');
      }
      const cancelledQuote = {
        ...currentQuote,
        status: 'exceptionally_cancelled',
        exceptionalCancelled: true,
        exceptionalCancelReason: cleanReason,
        exceptionalCancelledAt: cancelledAt,
        exceptionalCancelledBy: userId,
        exceptionalCancelledByName: actorName,
      };
      data.quotes[quoteIndex] = cancelledQuote;
      cancellation = { quote: cancelledQuote, alreadyCancelled: false };

      (data.sales || []).forEach((sale, index) => {
        if (sale.id === currentQuote.saleId || sale.quoteId === currentQuote.id) {
          data.sales[index] = {
            ...sale,
            quoteExceptionallyCancelled: true,
            quoteExceptionalCancelReason: cleanReason,
            quoteExceptionallyCancelledAt: cancelledAt,
          };
        }
      });
    });
    return cancellation;
  }

  const { error } = await supabase.rpc('cancel_quote_exceptionally', {
    p_quote_id: quote.id,
    p_justification: cleanReason,
  });
  if (error?.code === '22023') {
    const current = await getDoc(doc(db, 'quotes', quote.id));
    if (current.exists()
      && (current.data().exceptionalCancelled || current.data().status === 'exceptionally_cancelled')) {
      return { quote: current.data(), alreadyCancelled: true };
    }
  }
  if (error) throw error;
  const cancelled = await getDoc(doc(db, 'quotes', quote.id));
  if (!cancelled.exists()
    || (!cancelled.data().exceptionalCancelled && cancelled.data().status !== 'exceptionally_cancelled')) {
    throw new Error('O cancelamento excepcional não foi confirmado no orçamento. Atualize a tela antes de tentar novamente.');
  }
  return { quote: cancelled.data(), alreadyCancelled: false };
}

export async function sendChatMessage({ recipientId, text, messageId, senderId, senderName }) {
  if (demoMode) {
    const conversationId = [senderId, recipientId].sort().join('__');
    const sentAt = serverTimestamp();
    const batch = writeBatch(db);
    batch.set(doc(db, 'chatConversations', conversationId), {
      participants: [senderId, recipientId].sort(),
      lastMessage: text,
      lastMessageAt: sentAt,
      lastSenderId: senderId,
    });
    batch.set(doc(collection(db, 'chatMessages'), messageId), {
      conversationId,
      senderId,
      senderName,
      recipientId,
      text,
      createdAt: sentAt,
    });
    await batch.commit();
    return;
  }
  const { error } = await supabase.rpc('send_chat_message', {
    p_recipient_id: recipientId,
    p_message_id: messageId,
    p_message_text: text,
  });
  if (error) throw error;
}

function applyWrites(data, writes) {
  for (const write of writes) {
    const document = requireLocalDocument(write.reference);
    const records = data[document.name];
    const index = records.findIndex((item) => item.id === document.id);
    if (write.type === 'update') {
      if (index < 0) throw new Error('O documento local não foi encontrado.');
      records[index] = { ...records[index], ...write.value };
    } else {
      const next = { ...write.value, id: document.id };
      if (index < 0) records.push(next);
      else records[index] = next;
    }
  }
}

export function getDemoAdmin() {
  const profile = readData().profiles.find((item) => item.id === demoAdmin.uid);
  if (!profile) throw new Error('O perfil local de demonstração não foi encontrado.');
  return { user: demoAdmin, profile };
}

export function authenticateDemo({ email, name, whatsappPhone, whatsappOptIn, signup }) {
  const normalizedEmail = email.trim().toLowerCase();
  const profiles = readData().profiles;
  let profile = profiles.find((item) => item.email.toLowerCase() === normalizedEmail);
  if (signup) {
    if (profile) {
      const error = new Error('Este e-mail já possui cadastro.');
      error.code = 'auth/email-already-in-use';
      throw error;
    }
    profile = {
      id: `demo-${makeId()}`,
      name: name.trim(),
      email: normalizedEmail,
      role: 'pending',
      permissions: [],
      active: false,
      whatsappPhone: String(whatsappPhone || '').replace(/\D/g, ''),
      whatsappOptIn: whatsappOptIn === true,
      createdAt: timestamp(),
    };
    writeData((data) => data.profiles.push(profile));
  } else if (!profile) {
    const error = new Error('E-mail ou senha inválidos.');
    error.code = 'auth/invalid-credential';
    throw error;
  }
  return { user: { uid: profile.id, email: profile.email }, profile };
}

export function resetDemoData() {
  localStorage.setItem(storageKey, JSON.stringify(makeSeedData()));
  notifyLocalSubscribers();
}