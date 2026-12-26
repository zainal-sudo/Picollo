import api from "./axios";

export interface LoginPayload {
  username: string;
  password: string;
}

export interface AuthMenu {
  menu_id: number;
  hak_view: string;
  hak_insert: string;
  hak_edit: string;
  hak_delete: string;
  hak_print: string;
  men_route?: string | null;
}

export interface AuthUser {
  kode: string;
  nama: string;
  level: string;
  cabang?: string;
  database?: string;
  menus?: AuthMenu[];
}

export interface LoginResponse {
  token: string;
  user: AuthUser;
}

/** Baris dropdown user di halaman login. */
export interface AuthUserOption {
  kode: string;
  nama: string;
}

export const authApi = {
  login: async (payload: LoginPayload): Promise<LoginResponse> => {
    const { data } = await api.post<{ success: boolean; data: LoginResponse }>(
      "/auth/login",
      payload,
    );
    return data.data;
  },

  /** Daftar seluruh user pada database aplikasi aktif. */
  listUsers: async (): Promise<AuthUserOption[]> => {
    const { data } = await api.get<{
      success: boolean;
      data: AuthUserOption[];
    }>("/auth/users");
    return data.data;
  },

  me: async (): Promise<AuthUser> => {
    const { data } = await api.get<{ success: boolean; data: AuthUser }>(
      "/auth/me",
    );
    return data.data;
  },
};
