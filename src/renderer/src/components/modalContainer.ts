import { createContext } from "react";

/**
 * The open native modal around a component. Everything outside it is inert, so
 * portaled controls such as select lists must render inside it.
 */
export const ModalContainerContext = createContext<HTMLElement | null>(null);
