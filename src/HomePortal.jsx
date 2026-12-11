import React, { useState } from 'react';
import {
  Activity, ArrowRight, BadgeDollarSign, Boxes, Building2, CircleDollarSign,
  FileText, LockKeyhole, LogOut, ShieldCheck, TrendingUp, Users, X,
} from 'lucide-react';
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile,
} from 'firebase/auth';
import { createModuleAccessRequest, ensureFirebaseProfile } from './data.js';
import { firebaseAuth } from './firebase.js';
import './HomePortal.css';

const availableModules = [
  { code: 'precificacao', icon: CircleDollarSign, title: 'Precificação', description: 'Custos, estoque, clientes, orçamentos, vendas, despesas e DRE em uma plataforma integrada.', route: '/precificacao' },
  { code: 'dre_custos', icon: TrendingUp, title: 'DRE & Custos', description: 'Indicadores financeiros e análise de custos para acompanhar os resultados do negócio.' },
  { code: 'diagnostico', icon: Activity, title: 'Diagnóstico Empresarial', description: 'Uma visão estruturada para identificar oportunidades e apoiar decisões de gestão.' },
];

const normalizePhone = (value) => String(value || '').replace(/\D/g, '');

export default function HomePortal({
  onDemoLogin, demoMode, formatError, user, profile, modulos = [],
  modulosLoading = false, modulosError = '', onLogout, accessNotice, onClearAccessNotice,
}) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requestingModule, setRequestingModule] = useState(null);
  const [requestMessage, setRequestMessage] = useState('');
  const [requestError, setRequestError] = useState('');
  const [requestSent, setRequestSent] = useState(false);
  const [requestSaving, setRequestSaving] = useState(false);

  function openModuleRequest(module) {
    setRequestingModule(module);
    setRequestMessage('');
    setRequestError('');
    setRequestSent(false);
  }

  async function submitModuleRequest(event) {
    event.preventDefault();
    if (!user || !requestingModule || requestSaving) return;
    setRequestSaving(true);
    setRequestError('');
    try {
      await createModuleAccessRequest(user.uid, requestingModule.code, requestMessage);
      setRequestSent(true);
    } catch (issue) {
      setRequestError(formatError(issue));
    } finally {
      setRequestSaving(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const email = String(form.get('email')).trim();
      const password = String(form.get('password'));
      const name = String(form.get('name') || '').trim();
      const whatsappPhone = normalizePhone(form.get('whatsappPhone'));
      const whatsappOptIn = form.get('whatsappOptIn') === 'on';
      if (demoMode) {
        await onDemoLogin({ email, name, whatsappPhone, whatsappOptIn, signup });
        return;
      }
      if (signup) {
        const credential = await createUserWithEmailAndPassword(firebaseAuth, email, password);
        await updateProfile(credential.user, { displayName: name });
        await ensureFirebaseProfile(credential.user, { name, whatsappPhone, whatsappOptIn });
      } else {
        const credential = await signInWithEmailAndPassword(firebaseAuth, email, password);
        await ensureFirebaseProfile(credential.user);
      }
    } catch (issue) {
      setError(formatError(issue));
    } finally {
      setBusy(false);
    }
  }

  return <main className="portal-home">
    <header className="portal-header">
      <a className="portal-brand" href="/" aria-label="KWD TECH - página inicial">
        <span className="portal-brand-mark">K</span>
        <span className="portal-brand-copy"><strong>KWD TECH</strong><small>TECNOLOGIA PARA NEGÓCIOS</small></span>
      </a>
      <nav className="portal-nav" aria-label="Navegação principal">
        <a href="#modulos">Módulos</a>
        <a href="#institucional">Institucional</a>
        <a className="portal-nav-cta" href={user ? '#modulos' : '#acesso'}>
          {user ? 'Meus módulos' : <><LockKeyhole size={15} /> Acessar portal</>}
        </a>
      </nav>
    </header>
    {accessNotice && <div className="portal-access-notice" role="status"><span>{accessNotice}</span><button type="button" onClick={onClearAccessNotice} aria-label="Fechar aviso"><X size={15} /></button></div>}

    <section className="portal-hero">
      <div className="portal-hero-inner">
        <div className="portal-hero-copy">
          <span className="portal-eyebrow"><span /> PORTAL DE GESTÃO KWD TECH</span>
          <h1>Mais clareza para gerir.<br /><span>Mais confiança para crescer.</span></h1>
          <p>Uma plataforma integrada para acompanhar custos, estoque, clientes, orçamentos e resultados do seu negócio.</p>
          <div className="portal-hero-actions">
            <a className="portal-primary-link" href="#acesso">Acessar plataforma <ArrowRight size={17} /></a>
            <a className="portal-secondary-link" href="#modulos">Conheça os módulos</a>
          </div>
          <div className="portal-trust-points">
            <span><ShieldCheck size={17} /> Acesso seguro</span>
            <span><Activity size={17} /> Gestão integrada</span>
            <span><BadgeDollarSign size={17} /> Decisões com dados</span>
          </div>
        </div>

        {user
          ? <section className="portal-login-card portal-welcome-card" id="acesso" aria-labelledby="portal-welcome-title">
            <div className="portal-login-icon"><Users size={20} /></div>
            <p className="portal-login-eyebrow">ÁREA DO CLIENTE</p>
            <h2 id="portal-welcome-title">Olá, {profile?.name || user.displayName || user.email}</h2>
            <p className="portal-login-description">{user.email}</p>
            {profile?.active === false && <p className="portal-profile-pending">Seu perfil aguarda liberação do administrador.</p>}
            <p className="portal-welcome-summary">{modulosLoading ? 'Verificando suas ferramentas…' : `${profile?.active ? modulos.length : 0} ${profile?.active && modulos.length === 1 ? 'ferramenta contratada' : 'ferramentas contratadas'}`}</p>
            <a className="portal-submit portal-welcome-link" href="#modulos">Ver meus módulos <ArrowRight size={17} /></a>
            <button type="button" className="portal-signout" onClick={onLogout}><LogOut size={15} /> Sair da conta</button>
          </section>
          : <section className="portal-login-card" id="acesso" aria-labelledby="portal-login-title">
            <div className="portal-login-icon"><LockKeyhole size={20} /></div>
            <p className="portal-login-eyebrow">ÁREA DO CLIENTE</p>
            <h2 id="portal-login-title">{signup ? 'Crie seu acesso' : 'Acesse seu portal'}</h2>
            <p className="portal-login-description">{signup ? 'Após o cadastro, um administrador libera seu perfil.' : 'Entre com seus dados para acessar a plataforma de gestão.'}</p>
            {demoMode && <div className="portal-demo-note">Demonstração: use admin@prisma.local ou darlan@prisma.local. Qualquer senha com pelo menos seis caracteres é aceita.</div>}
            <form className="portal-login-form" onSubmit={submit}>
              {signup && <>
                <label className="portal-field">Nome completo<input name="name" autoComplete="name" required /></label>
                <label className="portal-field">WhatsApp com DDI (opcional)<input name="whatsappPhone" type="tel" placeholder="+55 11 99999-9999" autoComplete="tel" /></label>
                <label className="portal-consent"><input name="whatsappOptIn" type="checkbox" /> Aceito receber mensagens do chat pelo WhatsApp.</label>
              </>}
              <label className="portal-field">E-mail<input name="email" type="email" autoComplete="email" placeholder="voce@empresa.com.br" required /></label>
              <label className="portal-field">Senha<input name="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'} minLength="6" placeholder="Sua senha" required /></label>
              {error && <p className="portal-login-error" role="alert">{error}</p>}
              <button className="portal-submit" disabled={busy}>{busy ? 'Aguarde…' : signup ? 'Criar acesso' : 'Entrar no portal'}<ArrowRight size={17} /></button>
            </form>
            <button type="button" className="portal-signup-toggle" onClick={() => { setSignup(!signup); setError(''); }}>
              {signup ? 'Já tenho uma conta · Entrar' : 'Primeiro acesso? Criar conta'}
            </button>
            <div className="portal-login-secure"><ShieldCheck size={15} /> Seus dados são protegidos por autenticação segura.</div>
          </section>}
      </div>
      <div className="portal-hero-orb portal-hero-orb-one" />
      <div className="portal-hero-orb portal-hero-orb-two" />
    </section>

    <section className="portal-modules" id="modulos">
      <div className="portal-section-heading">
        <span className="portal-eyebrow">GESTÃO EM UM SÓ LUGAR</span>
        <h2>As ferramentas certas para cada etapa do seu negócio.</h2>
        <p>Organize a rotina e acompanhe os principais indicadores com módulos conectados.</p>
      </div>
      {user && modulosError && <p className="portal-module-load-error" role="alert">{modulosError} As ferramentas permanecem bloqueadas até que a autorização possa ser verificada.</p>}
      <div className="portal-module-grid">
        {availableModules.map((module) => {
          const Icon = module.icon;
          const contracted = Boolean(profile?.active && modulos.includes(module.code));
          const status = modulosLoading ? 'Verificando…' : modulosError ? 'Indisponível' : contracted ? 'Contratado' : 'Disponível';
          return <article className="portal-module-card" key={module.code}>
          <div className="portal-module-card-top"><span className="portal-module-icon"><Icon size={21} /></span>
            {user && <span className={`portal-module-status ${contracted && !modulosLoading && !modulosError ? 'contracted' : ''}`}>{status}</span>}
          </div>
          <h3>{module.title}</h3>
          <p>{module.description}</p>
          <div className="portal-module-action">
            {!user
              ? <button type="button" className="portal-module-button secondary" onClick={() => openModuleRequest(module)}>Solicitar Adesão</button>
              : modulosLoading || modulosError
                ? <button type="button" className="portal-module-button secondary" disabled>{modulosLoading ? 'Verificando acesso…' : 'Acesso indisponível'}</button>
                : !profile?.active
                  ? <button type="button" className="portal-module-button secondary" disabled>Aguardando perfil</button>
                : contracted && module.route
                  ? <a className="portal-module-button primary" href={module.route}>Acessar Ferramenta <ArrowRight size={15} /></a>
                  : contracted
                    ? <button type="button" className="portal-module-button primary" disabled title="A rota desta ferramenta ainda não está disponível">Acessar Ferramenta</button>
                    : <button type="button" className="portal-module-button secondary" onClick={() => openModuleRequest(module)}>Solicitar Liberação</button>}
          </div>
          </article>;
        })}
      </div>
    </section>

    <footer className="portal-footer" id="institucional">
      <div className="portal-footer-inner">
        <div className="portal-footer-brand">
          <span className="portal-footer-mark">KW&D</span>
          <div><strong>KW&D Assessoria Contábil</strong><span>Assessoria próxima, gestão conectada.</span></div>
        </div>
        <p>Portal KWD TECH: tecnologia para apoiar a gestão e aproximar os dados do seu negócio das decisões do dia a dia.</p>
        <div className="portal-footer-bottom"><span>© {new Date().getFullYear()} KW&D Assessoria Contábil</span><span>Portal de Gestão KWD TECH</span></div>
      </div>
    </footer>
    {requestingModule && <div className="portal-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !requestSaving && setRequestingModule(null)}>
      <section className="portal-request-modal" role="dialog" aria-modal="true" aria-labelledby="portal-request-title">
        <button type="button" className="portal-modal-close" onClick={() => setRequestingModule(null)} aria-label="Fechar" disabled={requestSaving}><X size={18} /></button>
        <span className="portal-request-icon"><LockKeyhole size={19} /></span>
        <p className="portal-login-eyebrow">{user ? 'SOLICITAÇÃO DE ACESSO' : 'ADESÃO AO PORTAL'}</p>
        <h2 id="portal-request-title">{requestingModule.title}</h2>
        {!user
          ? <><p>Entre no portal para solicitar a liberação desta ferramenta. Sua solicitação ficará vinculada ao seu usuário.</p><button type="button" className="portal-submit" onClick={() => { setRequestingModule(null); document.getElementById('acesso')?.scrollIntoView({ behavior: 'smooth' }); }}>Ir para o login <ArrowRight size={16} /></button></>
          : requestSent
            ? <div className="portal-request-success" role="status"><ShieldCheck size={19} /><p>Sua solicitação foi registrada. A equipe da KW&D Assessoria Contábil poderá analisá-la.</p></div>
            : demoMode
              ? <p className="portal-demo-note">O registro de solicitações fica disponível no portal conectado ao Supabase.</p>
              : <form className="portal-request-form" onSubmit={submitModuleRequest}>
                <p>Solicite a liberação deste módulo. A equipe da KW&D Assessoria Contábil receberá seu pedido.</p>
                <label className="portal-field">Observação (opcional)<textarea value={requestMessage} onChange={(event) => setRequestMessage(event.currentTarget.value)} maxLength={500} rows={4} placeholder="Conte brevemente como pretende usar esta ferramenta." /></label>
                {requestError && <p className="portal-login-error" role="alert">{requestError}</p>}
                <button className="portal-submit" disabled={requestSaving}>{requestSaving ? 'Enviando…' : 'Enviar solicitação'}<ArrowRight size={16} /></button>
              </form>}
      </section>
    </div>}
  </main>;
}
