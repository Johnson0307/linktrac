import { createContext, useContext, useEffect, useState } from 'react';
const TemaContext = createContext({ tema: 'escuro', alternarTema: () => {} });
export function TemaProvider({ children }) {
  const [tema, setTema] = useState(() => { try { return localStorage.getItem('linktrac-tema') === 'claro' ? 'claro' : 'escuro'; } catch { return 'escuro'; } });
  useEffect(() => {
    document.documentElement.dataset.tema = tema;
    try { localStorage.setItem('linktrac-tema', tema); } catch { /* Preferência opcional em navegadores que bloqueiam armazenamento. */ }
  }, [tema]);
  return <TemaContext.Provider value={{ tema, alternarTema: () => setTema(t => t === 'escuro' ? 'claro' : 'escuro') }}>{children}</TemaContext.Provider>;
}
export const useTema = () => useContext(TemaContext);
