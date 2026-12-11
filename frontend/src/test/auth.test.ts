import { describe, expect, it, beforeEach } from "vitest";
import {
  authApi,
  getLocalPassword,
  changeLocalPassword,
  LOCAL_PASSWORD_KEY,
} from "@/lib/api";

describe("authApi", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("requires login by default when accessing the site", async () => {
    const me = await authApi.me();
    expect(me.authenticated).toBe(false);
  });

  it("successfully logs in with default local password 1111", async () => {
    const res = await authApi.login("1111");
    expect(res).toEqual({ ok: true });

    const me = await authApi.me();
    expect(me.authenticated).toBe(true);
  });

  it("fails to log in with incorrect password", async () => {
    await expect(authApi.login("wrong-password")).rejects.toThrow("Parol noto'g'ri");

    const me = await authApi.me();
    expect(me.authenticated).toBe(false);
  });

  it("clears session on logout", async () => {
    await authApi.login("1111");
    let me = await authApi.me();
    expect(me.authenticated).toBe(true);

    await authApi.logout();
    me = await authApi.me();
    expect(me.authenticated).toBe(false);
  });

  it("stores password in localStorage and allows changing it", async () => {
    expect(getLocalPassword()).toBe("1111");
    expect(localStorage.getItem(LOCAL_PASSWORD_KEY)).toBe("1111");

    const changeResult = changeLocalPassword("1111", "9999");
    expect(changeResult.ok).toBe(true);
    expect(getLocalPassword()).toBe("9999");
    expect(localStorage.getItem(LOCAL_PASSWORD_KEY)).toBe("9999");

    // Old password should now fail
    await expect(authApi.login("1111")).rejects.toThrow("Parol noto'g'ri");

    // New password should succeed
    const res = await authApi.login("9999");
    expect(res).toEqual({ ok: true });
  });
});
