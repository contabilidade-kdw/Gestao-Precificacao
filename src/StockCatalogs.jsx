import React, { useEffect, useState } from 'react';
import { addDoc, adjustMaterialStock, collection, deleteMaterial, doc, serverTimestamp, updateDoc, updateMaterial, writeBatch } from './data.js';
import { db } from './supabase.js';
import { BadgeDollarSign, Download, History, Package, Pencil, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';

const money = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
const quantityLabel = (value) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 }).format(Number(value) || 0);
const materialTypes = [
  { value: 'raw', label: 'Matéria-prima' },
  { value: 'packaging', label: 'Embalagem' },
  { value: 'supply', label: 'Insumo de produção' },
];
const typeLabel = (type) => materialTypes.find((item) => item.value === type)?.label || 'Insumo';
const stockState = (material) => Number(material.stock) <= 0
  ? { label: 'Sem estoque', className: 'empty' }
  : Number(material.stock) <= Number(material.minimumStock || 0)
    ? { label: 'Estoque baixo', className: 'low' }
    : { label: 'Em estoque', className: 'available' };
const currencyExport = (value) => Number(value || 0).toFixed(2).replace('.', ',');

function CatalogModal({ title, onClose, children, closeOnBackdrop = false, hideCloseButton = true }) {
  return <div className="modal-backdrop" onMouseDown={(event) => closeOnBackdrop && event.target === event.currentTarget && onClose()}>
    <section className="modal catalog-modal"><header><h2>{title}</h2>{!hideCloseButton && <button className="icon-button" onClick={onClose} aria-label="Fechar"><X size={19} /></button>}</header>{children}</section>
  </div>;
}

export function MaterialsCatalog({
  materials,
  materialMovements,
  products,
  onRun,
  user,
  profile,
  onDownloadTemplate,
  onImportMovement,
  onExportMaterials,
  onCreateMaterial,
  materialFilter,
  setMaterialFilter,
  categoryFilter,
  setCategoryFilter,
  statusFilter,
  setStatusFilter,
  monthFilter,
  setMonthFilter,
  movementTypeFilter,
  setMovementTypeFilter,
}) {
  const [editing, setEditing] = useState(null);
  const [movement, setMovement] = useState(null);
  const [historyMaterial, setHistoryMaterial] = useState(null);

  const movementMonths = [...new Set(materialMovements
    .filter((item) => item.createdAt)
    .map((item) => {
      const date = new Date(item.createdAt);
      return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    })
    .filter(Boolean))]
    .sort((a, b) => b.localeCompare(a));

  const visibleMaterials = materials.filter((material) => {
    const query = materialFilter.trim().toLocaleLowerCase('pt-BR');
    const state = stockState(material);
    const movements = materialMovements.filter((item) => item.materialId === material.id);
    const matchesMonth = !monthFilter || movements.some((item) => {
      if (!item.createdAt) return false;
      const date = new Date(item.createdAt);
      return !Number.isNaN(date.getTime())
        && `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` === monthFilter;
    });
    const matchesMovementType = !movementTypeFilter
      || (movementTypeFilter === 'import'
        ? movements.some((item) => item.type === 'import')
        : movements.some((item) => item.type !== 'import'));

    return (!query || `${material.name} ${material.sku || ''}`.toLocaleLowerCase('pt-BR').includes(query))
      && (!categoryFilter || material.category === categoryFilter)
      && (!statusFilter || state.className === statusFilter)
      && matchesMonth
      && matchesMovementType;
  });

  function exportMaterials() {
    const rows = [
      ['Nome', 'Código', 'Categoria', 'Saldo atual', 'Estoque mínimo', 'Unidade', 'Fornecedor', 'Custo unitário', 'Status'],
      ...materials.map((item) => [item.name, item.sku || '', typeLabel(item.category), item.stock, item.minimumStock, item.unit, item.supplier || '', currencyExport(item.unitCost), stockState(item).label]),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'estoque-de-materiais.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  async function saveMaterial(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const details = {
      name: String(data.get('name') || '').trim(),
      sku: String(data.get('sku') || '').trim(),
      category: String(data.get('category')),
      minimumStock: Number(data.get('minimumStock')),
      unit: String(data.get('unit') || '').trim(),
      supplier: String(data.get('supplier') || '').trim(),
      unitCost: Number(data.get('unitCost')),
      active: true,
    };
    const stock = Number(data.get('stock'));
    const succeeded = await onRun(async () => {
      if (editing?.material) {
        const costChanged = Number(editing.material.unitCost) !== details.unitCost;
        await updateMaterial(editing.material.id, {
          ...details,
          costUpdatedAt: costChanged ? serverTimestamp() : editing.material.costUpdatedAt,
        }, stock, user.uid, profile?.name || user.email);
      } else {
        const batch = writeBatch(db);
        const materialRef = doc(collection(db, 'materials'));
        batch.set(materialRef, { ...details, stock, createdAt: serverTimestamp() });
        const registrationRef = doc(collection(db, 'materialMovements'));
        batch.set(registrationRef, {
          materialId: materialRef.id, materialName: details.name, type: 'create', quantity: 0,
          reason: 'Cadastro manual', createdAt: serverTimestamp(), createdBy: user.uid,
          createdByName: profile?.name || user.email,
        });
        if (stock > 0) {
          const movementRef = doc(collection(db, 'materialMovements'));
          batch.set(movementRef, {
            materialId: materialRef.id, materialName: details.name, type: 'in', quantity: stock,
            reason: 'Estoque inicial', createdAt: serverTimestamp(), createdBy: user.uid,
            createdByName: profile?.name || user.email,
          });
        }
        await batch.commit();
      }
    });
    if (succeeded) setEditing(null);
  }

  async function saveMovement(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const quantity = Number(data.get('quantity'));
    const reason = String(data.get('reason') || '').trim();
    const succeeded = await onRun(async () => {
      if (movement.type === 'adjust') {
        const delta = quantity - Number(movement.material.stock || 0);
        if (delta === 0) throw new Error('O novo saldo informado é igual ao saldo atual.');
        await adjustMaterialStock(
          movement.material.id,
          Math.abs(delta),
          delta > 0 ? 'in' : 'out',
          reason,
          user.uid,
          profile?.name || user.email,
        );
      } else {
        await adjustMaterialStock(
          movement.material.id, quantity, movement.type, reason, user.uid, profile?.name || user.email,
        );
      }
    });
    if (succeeded) setMovement(null);
  }

  async function removeMaterial(material) {
    const linkedProducts = products.filter((product) => (product.composition?.materials || []).some((item) => item.materialId === material.id));
    if (linkedProducts.length) {
      await onRun(async () => { throw new Error(`Este material está vinculado a ${linkedProducts.length} produto(s) acabado(s). Remova-o das composições antes de excluir.`); });
      return;
    }
    if (!window.confirm(`Excluir o material "${material.name}"?`)) return;
    await onRun(() => deleteMaterial(material.id));
  }

  return <>
    <section className="panel catalog-panel">
      {<>
        <header className="panel-heading materials-table-heading">
          <div><h2>Materiais em estoque</h2><p className="muted">{visibleMaterials.length} de {materials.length} material(is)</p></div>
          <div className="materials-heading-actions">
            <button className="secondary-button" onClick={onDownloadTemplate}><Download size={15} /> Baixar modelo CSV</button>
            <button className="secondary-button" onClick={onImportMovement}><Upload size={15} /> Importar movimentação Êxitho (XLS)</button>
            <button className="secondary-button" onClick={onExportMaterials || exportMaterials}><Download size={15} /> Exportar estoque</button>
            <button className="primary-button" onClick={onCreateMaterial || (() => setEditing({}))}><Plus size={16} /> Novo material</button>
          </div>
        </header>
        <div className="materials-table-filters">
          <label className="field"><span>Material</span><input value={materialFilter} onChange={(event) => setMaterialFilter(event.currentTarget.value)} placeholder="Nome ou código" /></label>
          <label className="field"><span>Categoria</span><select value={categoryFilter} onChange={(event) => setCategoryFilter(event.currentTarget.value)}><option value="">Todas</option>{materialTypes.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
          <label className="field"><span>Status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.currentTarget.value)}><option value="">Todos</option><option value="available">Em estoque</option><option value="low">Estoque baixo</option><option value="empty">Sem estoque</option></select></label>
          <label className="field"><span>Mês</span><select value={monthFilter} onChange={(event) => setMonthFilter(event.currentTarget.value)}><option value="">Todos</option>{movementMonths.map((month) => {
            const [year, monthNumber] = month.split('-');
            return <option value={month} key={month}>{new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(Number(year), Number(monthNumber) - 1, 1))}</option>;
          })}</select></label>
          <label className="field"><span>Tipo</span><select value={movementTypeFilter} onChange={(event) => setMovementTypeFilter(event.currentTarget.value)}><option value="">Todos</option><option value="manual">Manual</option><option value="import">Importação</option></select></label>
        </div>
        {visibleMaterials.length > 0 && <>
        <div className="table-wrap materials-table-wrap">
          <table className="materials-table">
            <thead>
              <tr>
                <th>Material</th>
                <th>Categoria</th>
                <th>Saldo atual</th>
                <th>Mínimo</th>
                <th>Custo unitário</th>
                <th>Saldo final</th>
                <th>Status</th>
                <th className="materials-actions-heading">Ações</th>
              </tr>
            </thead>
            <tbody>
              {visibleMaterials.map((material) => {
                const state = stockState(material);
                return <tr key={material.id}>
                  <td className="material-name-cell"><strong>{material.name}</strong><span className="table-sub">{material.sku || 'Sem código'} · {material.unit}</span></td>
                  <td><em className={`category-tag ${material.category}`}>{typeLabel(material.category)}</em></td>
                  <td className="material-stock-cell"><strong>{quantityLabel(material.stock)} {material.unit}</strong></td>
                  <td>{quantityLabel(material.minimumStock)} {material.unit}</td>
                  <td><strong>{money(material.unitCost)}</strong></td>
                  <td><strong>{money(Number(material.stock || 0) * Number(material.unitCost || 0))}</strong></td>
                  <td><span className={`catalog-status ${state.className}`}>{state.label}</span></td>
                  <td className="materials-actions-cell">
                    <div className="materials-action-grid">
                      <button className="table-action-button" title="Registrar entrada" aria-label={`Registrar entrada de ${material.name}`} onClick={() => setMovement({ material, type: 'in' })}><Plus size={14} /><span>Entrada</span></button>
                      <button className="table-action-button" title="Registrar saída" aria-label={`Registrar saída de ${material.name}`} onClick={() => setMovement({ material, type: 'out' })}><span className="movement-minus">−</span><span>Saída</span></button>
                      <button className="table-action-button" title="Ajustar saldo" aria-label={`Ajustar saldo de ${material.name}`} onClick={() => setMovement({ material, type: 'adjust' })}><RotateCcw size={14} /><span>Ajustar</span></button>
                      <button className="table-action-button" title="Ver histórico" aria-label={`Ver histórico de ${material.name}`} onClick={() => setHistoryMaterial(material)}><History size={14} /><span>Histórico</span></button>
                      <button className="table-action-button" title="Editar material" aria-label={`Editar ${material.name}`} onClick={() => setEditing({ material })}><Pencil size={14} /><span>Editar</span></button>
                      <button className="table-action-button destructive" title="Excluir material" aria-label={`Excluir ${material.name}`} onClick={() => removeMaterial(material)}><Trash2 size={14} /><span>Excluir</span></button>
                    </div>
                  </td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
        </>}
        {visibleMaterials.length === 0 && <div className="empty-state"><Package size={22} /><strong>{materials.length ? 'Nenhum material encontrado' : 'Nenhum material cadastrado'}</strong><span>{materials.length ? 'Altere ou limpe os filtros.' : 'Use “Novo material” para começar o cadastro.'}</span></div>}
      </>}
    </section>
    {editing && <CatalogModal title={editing.material ? 'Editar material' : 'Novo material'} onClose={() => setEditing(null)}>
      <form className="modal-form" onSubmit={saveMaterial}>
        <Field label="Nome do material"><input name="name" required defaultValue={editing.material?.name || ''} /></Field>
        <div className="field-grid"><Field label="SKU / Código"><input name="sku" defaultValue={editing.material?.sku || ''} /></Field><Field label="Categoria"><select name="category" defaultValue={editing.material?.category || 'raw'}>{materialTypes.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}</select></Field></div>
        <div className="field-grid"><Field label="Saldo atual"><input name="stock" type="number" min="0" step="0.0001" required defaultValue={editing.material?.stock ?? 0} /></Field><Field label="Estoque mínimo"><input name="minimumStock" type="number" min="0" step="0.0001" required defaultValue={editing.material?.minimumStock ?? 0} /></Field></div>
        {editing.material && <p className="muted material-stock-edit-note">Alterações no saldo serão registradas no histórico de movimentações.</p>}
        <div className="field-grid"><Field label="Unidade de medida"><input name="unit" placeholder="un, kg, m², L..." required defaultValue={editing.material?.unit || ''} /></Field><Field label="Custo unitário (R$)"><input name="unitCost" type="number" min="0" step="0.0001" required defaultValue={editing.material?.unitCost ?? ''} /></Field></div>
        <Field label="Fornecedor principal"><input name="supplier" defaultValue={editing.material?.supplier || ''} /></Field>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancelar</button><button className="primary-button">Salvar material</button></div>
      </form>
    </CatalogModal>}
    {movement && <CatalogModal title={movement.type === 'in' ? 'Registrar entrada' : movement.type === 'out' ? 'Registrar saída' : 'Ajustar saldo'} onClose={() => setMovement(null)}>
      <form className="modal-form" onSubmit={saveMovement}>
        <p className="muted">{movement.material.name} · saldo atual: {quantityLabel(movement.material.stock)} {movement.material.unit}</p>
        <Field label={movement.type === 'adjust' ? 'Novo saldo' : 'Quantidade'}><input name="quantity" type="number" min="0" step="0.0001" required autoFocus defaultValue={movement.type === 'adjust' ? movement.material.stock : ''} /></Field>
        <Field label="Motivo"><input name="reason" placeholder={movement.type === 'in' ? 'Ex.: compra, reposição' : movement.type === 'out' ? 'Ex.: consumo, perda' : 'Ex.: correção de inventário'} required /></Field>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setMovement(null)}>Cancelar</button><button className="primary-button">Confirmar movimentação</button></div>
      </form>
    </CatalogModal>}
    {historyMaterial && <CatalogModal title={`Histórico · ${historyMaterial.name}`} onClose={() => setHistoryMaterial(null)}>
      <div className="table-wrap catalog-history"><table><thead><tr><th>Data</th><th>Movimento</th><th>Quantidade</th><th>Motivo</th><th>Responsável</th></tr></thead><tbody>
        {materialMovements.filter((item) => item.materialId === historyMaterial.id).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map((item) => <tr key={item.id}><td>{item.createdAt ? new Date(item.createdAt).toLocaleString('pt-BR') : '—'}</td><td>{item.type === 'create' ? 'Cadastro' : item.type === 'import' ? 'Importação' : item.type === 'in' ? 'Entrada' : 'Saída'}</td><td>{item.type === 'create' ? '—' : `${quantityLabel(item.quantity)} ${historyMaterial.unit}`}</td><td>{item.reason || '—'}</td><td>{item.createdByName || '—'}</td></tr>)}
      </tbody></table>{!materialMovements.some((item) => item.materialId === historyMaterial.id) && <div className="empty-state">Nenhuma movimentação registrada.</div>}</div>
    </CatalogModal>}
  </>;
}

function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

const finishedDraftKey = 'atrativa-finished-product-draft';

const defaultCostRows = () => [
  { nature: 'Mão de obra', classification: 'direct', description: '', basis: 'Horas × valor/hora', amount: '' },
  { nature: 'Frete', classification: 'direct', description: '', basis: 'Valor fixo / %', amount: '' },
  { nature: 'Depreciação', classification: 'indirect', description: '', basis: 'Rateio por hora / %', amount: '' },
  { nature: 'Outros custos indiretos', classification: 'indirect', description: '', basis: 'Rateio fixo / %', amount: '' },
];
const legacyCosts = (product) => [
  { nature: 'Matéria-prima / compra', classification: 'direct', description: 'Custo legado do produto', basis: 'Valor unitário', amount: Number(product.purchaseCost) || 0 },
  { nature: 'Mão de obra', classification: 'direct', description: 'Custo legado do produto', basis: 'Valor unitário', amount: Number(product.laborCost) || 0 },
  { nature: 'Embalagem', classification: 'direct', description: 'Custo legado do produto', basis: 'Valor unitário', amount: Number(product.packagingCost) || 0 },
  { nature: 'Outros custos diretos', classification: 'direct', description: 'Custo legado do produto', basis: 'Valor unitário', amount: Number(product.otherCost) || 0 },
];

export function FinishedProductsCatalog({ products, materials, productCost, onRun, screen, onScreenChange }) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(null);
  const [materialRows, setMaterialRows] = useState([]);
  const [costRows, setCostRows] = useState(defaultCostRows);
  const currentMaterials = materials;
  const availableMaterials = currentMaterials.filter((entry) => Number(entry.stock) > 0);
  const visibleProducts = products.filter((item) => {
    const query = search.trim().toLocaleLowerCase('pt-BR');
    const status = item.status === 'inactive' ? 'inactive' : item.status === 'draft' ? 'draft' : 'active';
    return (!query || `${item.name} ${item.sku || ''}`.toLocaleLowerCase('pt-BR').includes(query))
      && (!statusFilter || status === statusFilter);
  });
  const materialSubtotal = materialRows.reduce((sum, item) => {
    const material = currentMaterials.find((entry) => entry.id === item.materialId);
    return sum + (Number(item.quantity) || 0) * (Number(material?.unitCost ?? item.unitCost) || 0);
  }, 0);
  const costTotal = costRows.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const totalCost = materialSubtotal + costTotal;

  function beginEdit(product = null, duplicate = false) {
    const previous = product?.composition;
    const nextEditing = product ? { ...product, duplicate } : null;
    const nextDraft = {
      name: duplicate ? `${product?.name || ''} (cópia)` : product?.name || '',
      sku: duplicate ? '' : product?.sku || '',
      category: product?.category || '',
      salesUnit: product?.salesUnit || 'un',
      stock: duplicate ? '0' : String(Number(product?.stock) || 0),
      status: product?.status === 'draft' ? 'draft' : 'active',
      productionHoursPerUnit: String(Number(product?.productionHoursPerUnit) || 0),
      monthlyVolume: String(Number(product?.monthlyVolume) || 1),
      rateioEnabled: product ? product.rateioEnabled !== false : true,
    };
    const nextMaterials = (previous?.materials || []).map((item) => ({ ...item }));
    const nextCosts = (previous?.costs || (product ? legacyCosts(product) : defaultCostRows())).map((item) => ({ ...item }));

    setEditing(nextEditing);
    setDraft(nextDraft);
    setMaterialRows(nextMaterials);
    setCostRows(nextCosts);
    sessionStorage.setItem(finishedDraftKey, JSON.stringify({
      editing: nextEditing,
      draft: nextDraft,
      materialRows: nextMaterials,
      costRows: nextCosts,
    }));
    onScreenChange('cadastro-produto');
  }

  function closeEditor() {
    sessionStorage.removeItem(finishedDraftKey);
    setEditing(null);
    setDraft(null);
    setMaterialRows([]);
    setCostRows(defaultCostRows());
    onScreenChange('produtos');
  }

  useEffect(() => {
    if (screen === 'cadastro-produto' && draft) {
      sessionStorage.setItem(finishedDraftKey, JSON.stringify({ editing, draft, materialRows, costRows }));
    }
  }, [screen, editing, draft, materialRows, costRows]);

  useEffect(() => {
    if (screen === 'cadastro-produto' && !draft) {
      const saved = sessionStorage.getItem(finishedDraftKey);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed?.draft) {
            setEditing(parsed.editing || null);
            setDraft({
              ...parsed.draft,
              productionHoursPerUnit: parsed.draft.productionHoursPerUnit ?? '0',
              monthlyVolume: parsed.draft.monthlyVolume ?? String(Number(parsed.editing?.monthlyVolume) || 1),
              rateioEnabled: parsed.draft.rateioEnabled ?? parsed.editing?.rateioEnabled ?? false,
            });
            setMaterialRows(parsed.materialRows || []);
            setCostRows(parsed.costRows || defaultCostRows());
            return;
          }
        } catch {
          sessionStorage.removeItem(finishedDraftKey);
        }
      }
      beginEdit();
    }
  }, [screen, draft]);

  function updateDraft(key, value) { setDraft((current) => ({ ...current, [key]: value })); }
  function updateMaterialRow(index, key, value) {
    setMaterialRows((rows) => rows.map((row, rowIndex) => {
      if (rowIndex !== index) return row;
      const next = { ...row, [key]: value };
      if (key === 'materialId') {
        const selected = currentMaterials.find((item) => item.id === value);
        next.unitCost = Number(selected?.unitCost) || 0;
      }
      return next;
    }));
  }
  function updateCostRow(index, key, value) {
    setCostRows((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row));
  }
  async function saveProduct(event, statusOverride) {
    event.preventDefault();
    if (!draft.name.trim()) return;
    if (materialRows.some((item) => !item.materialId || !(Number(item.quantity) > 0))) {
      await onRun(async () => { throw new Error('Selecione um material e informe uma quantidade maior que zero em cada linha da composição.'); });
      return;
    }
    const composition = {
      materials: materialRows.map((item) => {
        const material = currentMaterials.find((entry) => entry.id === item.materialId);
        return { materialId: item.materialId, materialName: material?.name || item.materialName || '', quantity: Number(item.quantity), unit: material?.unit || item.unit || '', unitCost: Number(material?.unitCost ?? item.unitCost) || 0 };
      }),
      costs: costRows.map((item) => ({ ...item, amount: Number(item.amount) || 0 })),
    };
    const details = {
      name: draft.name.trim(), sku: draft.sku.trim(), category: draft.category.trim(),
      salesUnit: draft.salesUnit.trim() || 'un', finishedGood: true,
      status: statusOverride || draft.status, composition, unitCost: totalCost,
      stock: Math.max(0, Math.floor(Number(draft.stock) || 0)),
      margin: Number(editing?.margin) || 30,
      rateioEnabled: draft.rateioEnabled === true,
      monthlyVolume: Math.max(1, Number(draft.monthlyVolume) || 1),
      productionHoursPerUnit: Math.max(0, Number(draft.productionHoursPerUnit) || 0),
      description: editing?.description || '',
    };
    const success = await onRun(async () => {
      if (editing && !editing.duplicate) await updateDoc(doc(db, 'products', editing.id), details);
      else await addDoc(collection(db, 'products'), { ...details, createdAt: serverTimestamp() });
    });
    if (success) closeEditor();
  }
  function exportCatalog() {
    const rows = [['Nome', 'SKU', 'Unidade de venda', 'Estoque', 'Status', 'Custo unitário'], ...visibleProducts.map((item) => [
      item.name, item.sku || '', item.salesUnit || 'un', Number(item.stock) || 0, item.status === 'inactive' ? 'Inativo' : item.status === 'draft' ? 'Rascunho' : 'Ativo', productCost(item),
    ])];
    const csv = `\uFEFF${rows.map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'catalogo-produtos-acabados.csv';
    link.click();
    URL.revokeObjectURL(url);
  }
  async function toggleActive(product) {
    await onRun(() => updateDoc(doc(db, 'products', product.id), { status: product.status === 'inactive' ? 'active' : 'inactive' }));
  }

  if (screen === 'cadastro-produto') {
    if (!draft) return null;
    return <section className="panel composition-page">
    <header className="catalog-heading composition-heading">
      <div><h2>Cadastro e composição de custo do produto acabado</h2><p className="muted">Defina todos os insumos, embalagens, mão de obra, frete, depreciação e demais custos que formam o custo unitário.</p></div>
      <button className="secondary-button" type="button" onClick={closeEditor}><RotateCcw size={14} /> Voltar para listagem</button>
    </header>
    <form className="composition-form" onSubmit={saveProduct}>
      <section className="composition-block">
        <header><h3>A. Dados Gerais do Produto</h3><span className="category-tag">Identificação</span></header>
        <div className="composition-fields">
          <Field label="Nome do Produto Acabado"><input required value={draft.name} onChange={(event) => updateDraft('name', event.currentTarget.value)} /></Field>
          <Field label="Código / SKU"><input value={draft.sku} onChange={(event) => updateDraft('sku', event.currentTarget.value)} /></Field>
          <Field label="Categoria"><input value={draft.category} onChange={(event) => updateDraft('category', event.currentTarget.value)} placeholder="Ex.: Painéis" /></Field>
          <Field label="Unidade de Venda"><input value={draft.salesUnit} onChange={(event) => updateDraft('salesUnit', event.currentTarget.value)} placeholder="un, m²..." /></Field>
          <Field label="Saldo em Estoque (un.)"><input type="number" min="0" step="1" required value={draft.stock} onChange={(event) => updateDraft('stock', event.currentTarget.value)} /></Field>
          <Field label="Volume mensal estimado (un.)"><input type="number" min="1" step="1" required value={draft.monthlyVolume} onChange={(event) => updateDraft('monthlyVolume', event.currentTarget.value)} /></Field>
          <Field label="Horas de produção por unidade"><input type="number" min="0" step="0.01" value={draft.productionHoursPerUnit} onChange={(event) => updateDraft('productionHoursPerUnit', event.currentTarget.value)} /></Field>
          <label className="check-label"><input type="checkbox" checked={draft.rateioEnabled} onChange={(event) => updateDraft('rateioEnabled', event.currentTarget.checked)} /> Incluir despesas indiretas rateadas neste produto</label>
        </div>
      </section>
      <section className="composition-block">
        <header><h3>B. Materiais, Insumos e Embalagens (vinculados ao Estoque de Materiais)</h3><button className="primary-button" type="button" onClick={() => setMaterialRows((rows) => [...rows, { materialId: '', quantity: 1, unitCost: 0 }])}><Plus size={14} /> Adicionar material do estoque</button></header>
        <div className="table-wrap composition-table"><table><thead><tr><th>Material (estoque)</th><th>Tipo</th><th>Qtd. por produto</th><th>Un.</th><th>Custo unit. (estoque)</th><th>Subtotal</th><th>Ação</th></tr></thead><tbody>
          {materialRows.map((item, index) => {
            const material = currentMaterials.find((entry) => entry.id === item.materialId);
            const unitCost = Number(material?.unitCost ?? item.unitCost) || 0;
            return <tr key={`${item.materialId}-${index}`}>
              <td><select aria-label={`Material da linha ${index + 1}`} value={item.materialId} onChange={(event) => updateMaterialRow(index, 'materialId', event.currentTarget.value)}><option value="">Selecionar material</option>{availableMaterials.map((entry) => <option value={entry.id} key={entry.id}>{entry.name} · {typeLabel(entry.category)}</option>)}</select></td>
              <td><span className={`category-tag ${material?.category || ''}`}>{material ? typeLabel(material.category) : '—'}</span></td>
              <td><input aria-label="Quantidade por produto" type="number" min="0.0001" step="0.0001" value={item.quantity} onChange={(event) => updateMaterialRow(index, 'quantity', event.currentTarget.value)} /></td>
              <td>{material?.unit || item.unit || '—'}</td><td>{money(unitCost)}</td><td><strong>{money((Number(item.quantity) || 0) * unitCost)}</strong></td>
              <td><button className="danger-icon-button" type="button" aria-label="Remover material" onClick={() => setMaterialRows((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><X size={15} /></button></td>
            </tr>;
          })}
          {!materialRows.length && <tr><td colSpan="7" className="composition-empty">Nenhum material adicionado. Use somente materiais cadastrados no Estoque de Materiais.</td></tr>}
        </tbody></table></div>
      </section>
      <section className="composition-block">
        <header><h3>C. Mão de Obra, Frete, Depreciação e Demais Custos Diretos e Indiretos</h3><button className="secondary-button" type="button" onClick={() => setCostRows((rows) => [...rows, { nature: 'Novo custo', classification: 'indirect', description: '', basis: '', amount: '' }])}><Plus size={14} /> Adicionar item de custo</button></header>
        <div className="table-wrap composition-table"><table><thead><tr><th>Natureza do custo</th><th>Classificação</th><th>Descrição / etapa</th><th>Base de cálculo</th><th>Valor unitário</th><th>Ação</th></tr></thead><tbody>
          {costRows.map((item, index) => <tr key={index}>
            <td><input aria-label="Natureza do custo" value={item.nature} onChange={(event) => updateCostRow(index, 'nature', event.currentTarget.value)} /></td>
            <td><select aria-label="Classificação do custo" value={item.classification} onChange={(event) => updateCostRow(index, 'classification', event.currentTarget.value)}><option value="direct">Custo direto</option><option value="indirect">Custo indireto</option></select></td>
            <td><input aria-label="Descrição / etapa" value={item.description} onChange={(event) => updateCostRow(index, 'description', event.currentTarget.value)} /></td>
            <td><input aria-label="Base de cálculo" value={item.basis} onChange={(event) => updateCostRow(index, 'basis', event.currentTarget.value)} /></td>
            <td><input aria-label="Valor unitário" type="number" min="0" step="0.01" value={item.amount} onChange={(event) => updateCostRow(index, 'amount', event.currentTarget.value)} /></td>
            <td><button className="danger-icon-button" type="button" aria-label="Remover item de custo" onClick={() => setCostRows((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><X size={15} /></button></td>
          </tr>)}
        </tbody></table></div>
      </section>
      <section className="composition-block cost-summary-block">
        <header><h3>D. Resumo da Formação de Custo Unitário</h3><span className="muted">Calculado automaticamente a partir dos blocos B e C</span></header>
        <div className="table-wrap"><table><thead><tr><th>Componente de custo</th><th>Participação (%)</th><th>Valor unitário</th></tr></thead><tbody>
          <tr><td>Materiais, Insumos e Embalagens (Estoque)</td><td>{totalCost ? `${(materialSubtotal / totalCost * 100).toFixed(1)}%` : '0%'}</td><td>{money(materialSubtotal)}</td></tr>
          <tr><td>Mão de obra direta</td><td>{totalCost ? `${(costRows.filter((item) => item.nature.toLocaleLowerCase('pt-BR').includes('mão de obra')).reduce((sum, item) => sum + (Number(item.amount) || 0), 0) / totalCost * 100).toFixed(1)}%` : '0%'}</td><td>{money(costRows.filter((item) => item.nature.toLocaleLowerCase('pt-BR').includes('mão de obra')).reduce((sum, item) => sum + (Number(item.amount) || 0), 0))}</td></tr>
          <tr><td>Frete</td><td>{totalCost ? `${(costRows.filter((item) => item.nature.toLocaleLowerCase('pt-BR').includes('frete')).reduce((sum, item) => sum + (Number(item.amount) || 0), 0) / totalCost * 100).toFixed(1)}%` : '0%'}</td><td>{money(costRows.filter((item) => item.nature.toLocaleLowerCase('pt-BR').includes('frete')).reduce((sum, item) => sum + (Number(item.amount) || 0), 0))}</td></tr>
          <tr><td>Depreciação e demais custos indiretos</td><td>{totalCost ? `${(costRows.filter((item) => item.classification === 'indirect' && !item.nature.toLocaleLowerCase('pt-BR').includes('frete') && !item.nature.toLocaleLowerCase('pt-BR').includes('mão de obra')).reduce((sum, item) => sum + (Number(item.amount) || 0), 0) / totalCost * 100).toFixed(1)}%` : '0%'}</td><td>{money(costRows.filter((item) => item.classification === 'indirect' && !item.nature.toLocaleLowerCase('pt-BR').includes('frete') && !item.nature.toLocaleLowerCase('pt-BR').includes('mão de obra')).reduce((sum, item) => sum + (Number(item.amount) || 0), 0))}</td></tr>
          <tr className="composition-total"><td>Custo Unitário Total do Produto Acabado (alimenta o Orçamento)</td><td>100%</td><td>{money(totalCost)}</td></tr>
        </tbody></table></div>
        <div className="composition-footer"><button type="button" className="secondary-button" onClick={closeEditor}>Cancelar</button><div className="button-group"><button type="button" className="secondary-button" onClick={(event) => saveProduct(event, 'draft')}>Salvar como rascunho</button><button className="primary-button"><BadgeDollarSign size={15} /> Salvar produto acabado</button></div></div>
      </section>
    </form>
    </section>;
  }

  if (screen !== 'produtos') return null;
  return <>
    <section className="panel catalog-panel">
      <header className="catalog-heading">
        <div><h2>Produtos acabados</h2><p className="muted">Gerencie o catálogo de venda e a ficha técnica de composição de custos diretos e indiretos de cada produto.</p></div>
        <div className="button-group"><button className="secondary-button" onClick={exportCatalog}><Download size={15} /> Exportar catálogo</button><button className="primary-button" onClick={() => beginEdit()}><Plus size={16} /> Novo produto acabado</button></div>
      </header>
      <div className="catalog-filters">
        <input aria-label="Buscar produto acabado" placeholder="Buscar produto acabado..." value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
        <select aria-label="Filtrar status de produto" value={statusFilter} onChange={(event) => setStatusFilter(event.currentTarget.value)}><option value="">Status: Todos</option><option value="active">Ativo para venda</option><option value="draft">Rascunho</option><option value="inactive">Inativo</option></select>
        <span className="muted">Custos sincronizados com Estoque de Materiais</span>
      </div>
      <div className="horizontal-card-list">
        {visibleProducts.map((product) => {
          const compositionMaterials = Array.isArray(product.composition?.materials) ? product.composition.materials : [];
          const compositionCosts = Array.isArray(product.composition?.costs) ? product.composition.costs : [];
          const materialCost = compositionMaterials.reduce((sum, row) => {
            const material = currentMaterials.find((entry) => entry.id === row?.materialId);
            return sum + (Number(row?.quantity) || 0) * Number(material?.unitCost ?? row?.unitCost ?? 0);
          }, 0);
          const laborCost = compositionCosts.filter((item) => String(item?.nature || '').toLocaleLowerCase('pt-BR').includes('mão de obra')).reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);
          const freightCost = compositionCosts.filter((item) => {
            const nature = String(item?.nature || '').toLocaleLowerCase('pt-BR');
            return nature.includes('frete') || nature.includes('depreciação');
          }).reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);
          const indirectCost = compositionCosts.filter((item) => {
            const nature = String(item?.nature || '').toLocaleLowerCase('pt-BR');
            return item?.classification === 'indirect' && !nature.includes('frete')
              && !nature.includes('depreciação') && !nature.includes('mão de obra');
          }).reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);
          const adjusted = compositionMaterials.some((row) => {
            const current = currentMaterials.find((item) => item.id === row?.materialId);
            return current && Number(current.unitCost) !== Number(row?.unitCost);
          });
          const state = product.status === 'inactive' ? 'inactive' : product.status === 'draft' ? 'draft' : 'active';
          return <article className="horizontal-card finished-product-card" key={product.id}>
            <header className="horizontal-card-header">
              <div className="catalog-title"><strong>{product.name}</strong><span>{product.sku || 'Sem código'} · Venda por {product.salesUnit || 'un'} · Estoque: {quantityLabel(product.stock)} {product.salesUnit || 'un'}</span></div>
              <div className="catalog-status-price">{adjusted && <span className="catalog-status low">Custo alterado no estoque</span>}<span className={`catalog-status ${state}`}>{state === 'active' ? 'Ativo para venda' : state === 'draft' ? 'Rascunho' : 'Inativo'}</span><strong>Custo Total: {money(productCost(product))}</strong></div>
            </header>
            <div className="finished-cost-grid">
              <div><small>Materiais & embalagens</small><strong>{money(compositionMaterials.length ? materialCost : (Number(product.purchaseCost) || 0) + (Number(product.packagingCost) || 0))}</strong><span>{compositionMaterials.length} insumo(s) do estoque</span></div>
              <div><small>Mão de obra</small><strong>{money(compositionCosts.length ? laborCost : product.laborCost || 0)}</strong><span>Horas / etapas</span></div>
              <div><small>Frete & depreciação</small><strong>{money(compositionCosts.length ? freightCost : 0)}</strong><span>Frete + depreciação</span></div>
              <div><small>Outros custos indiretos</small><strong>{money(compositionCosts.length ? indirectCost : product.otherCost || 0)}</strong><span>Rateios e indiretos</span></div>
            </div>
            {adjusted && <p className="catalog-alert warning"><strong>Reajuste detectado:</strong> Um ou mais insumos vinculados tiveram o custo unitário atualizado no Estoque de Materiais. Revise a composição antes de emitir novos orçamentos.</p>}
            <footer className="catalog-actions">
              <div className="button-group"><button className="primary-button" onClick={() => beginEdit(product)}><Package size={14} /> {adjusted ? 'Revisar composição' : 'Ficha técnica / Custos'}</button><button className="secondary-button" onClick={() => beginEdit(product, true)}>Duplicar produto</button></div>
              <div className="button-group"><button className="secondary-button" onClick={() => beginEdit(product)}><Pencil size={14} /> Editar</button><button className="danger-button" onClick={() => toggleActive(product)}>{state === 'inactive' ? 'Ativar' : 'Inativar'}</button></div>
            </footer>
          </article>;
        })}
        {!visibleProducts.length && <div className="empty-state"><Package size={26} /><p>{products.length ? 'Nenhum produto corresponde aos filtros.' : 'Cadastre o primeiro produto acabado e sua composição de custos.'}</p></div>}
      </div>
    </section>
  </>;
}