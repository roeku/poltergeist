'use client';
import { createContext, useContext } from 'react';
/** Whether the person may connect, disconnect or switch accounts (owner role). The routes check again; this only hides the buttons. */
export const ConnectCapsContext = createContext<{ canEdit: boolean }>({ canEdit: true });
export const useConnectCaps = () => useContext(ConnectCapsContext);
