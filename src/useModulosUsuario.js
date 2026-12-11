import { useEffect, useState } from 'react';
import { listUserModules } from './data.js';
import { demoMode } from './supabase.js';

export function useModulosUsuario(userId) {
  const [state, setState] = useState({
    userId: null,
    modulos: [],
    carregando: false,
    erro: null,
  });

  useEffect(() => {
    let active = true;
    if (!userId) {
      setState({ userId: null, modulos: [], carregando: false, erro: null });
      return () => { active = false; };
    }

    setState({ userId, modulos: [], carregando: true, erro: null });
    const loadModules = demoMode
      ? Promise.resolve(['precificacao'])
      : listUserModules(userId);
    loadModules
      .then((modules) => {
        if (active) setState({ userId, modulos: modules, carregando: false, erro: null });
      })
      .catch((issue) => {
        if (active) {
          setState({ userId, modulos: [], carregando: false, erro: issue });
        }
      })

    return () => { active = false; };
  }, [userId]);

  const currentState = state.userId === userId
    ? state
    : { userId, modulos: [], carregando: Boolean(userId), erro: null };

  return {
    modulos: currentState.modulos,
    carregando: currentState.carregando,
    erro: currentState.erro,
  };
}
