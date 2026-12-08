import { redirect, useRouteLoaderData } from "react-router";
import { ApiError, type Me, getMe, loginPath } from "../api/client";

export const SESSION_ROUTE_ID = "session";

/**
 * Guarda das rotas autenticadas (loader do layout): sem sessão, vai para
 * /login?next=<rota pedida>. Outros erros sobem para o errorElement — não
 * tratamos falha da API como "deslogado".
 */
export async function requireSession({
  request,
}: {
  request: Request;
}): Promise<Me> {
  try {
    return await getMe({ redirectOnUnauthorized: false });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      const url = new URL(request.url);
      throw redirect(loginPath(`${url.pathname}${url.search}`));
    }
    throw error;
  }
}

export function useSessionUser(): Me {
  const user = useRouteLoaderData(SESSION_ROUTE_ID) as Me | undefined;
  if (!user) throw new Error("useSessionUser outside the session route");
  return user;
}
