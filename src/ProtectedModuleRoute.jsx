import { useEffect } from 'react';

export default function ProtectedModuleRoute({
  modulo, user, profile, modulos, carregando, erro, onDenied, children,
}) {
  const authorized = Boolean(
    user
    && profile?.active
    && modulos.includes(modulo),
  );

  useEffect(() => {
    if (carregando || authorized) return;
    const message = erro
      ? 'Não foi possível confirmar sua autorização. Tente novamente mais tarde.'
      : !user
        ? 'Entre no portal para acessar essa ferramenta.'
        : !profile?.active
          ? 'Seu perfil ainda não está liberado para acessar as ferramentas.'
          : 'Você ainda não tem liberação ativa para essa ferramenta.';
    onDenied(message);
  }, [carregando, authorized, erro, user, profile?.active, onDenied]);

  if (carregando) {
    return <div className="loading-screen"><div className="spinner" />Verificando acesso ao módulo…</div>;
  }
  return authorized ? children : null;
}
