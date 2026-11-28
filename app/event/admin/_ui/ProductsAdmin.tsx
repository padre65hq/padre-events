"use client";

import { useCallback, useEffect, useState } from "react";

import styles from "../../social.module.css";
import { Loader } from "../../_ui/bits";
import { api, ApiError } from "../../_ui/client";
import admin from "../admin.module.css";

type Product = { id: string; name: string; url: string; active: boolean; tags: number };
const EMPTY = { id: "", name: "", url: "https://padre65.com/products/", active: true };

/** Products come from padre65.com (Import) or are entered by hand; the link must be a padre65.com page. */
export default function ProductsAdmin() {
  const [list, setList] = useState<Product[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [find, setFind] = useState("");

  const load = useCallback(async () => {
    try {
      setList((await api<{ products: Product[] }>("/event/api/admin/products")).products);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : "Couldn’t load products.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount; state is only set after the await
    load();
  }, [load]);

  const save = async (p: typeof EMPTY) => {
    setBusy(true);
    setNotice("");
    try {
      await api("/event/api/admin/products", { body: p });
      setForm(EMPTY);
      setEditing(false);
      setNotice("Saved.");
      await load();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : "Couldn’t save.");
    } finally {
      setBusy(false);
    }
  };

  const slug = (name: string) =>
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64);

  // Every word typed must appear in the name (accents and case ignored).
  const fold = (v: string) => v.toLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "");
  const words = fold(find).split(/[^a-z0-9*]+/).filter(Boolean);
  const shown = (list ?? []).filter((p) => words.every((w) => fold(p.name).includes(w)));

  return (
    <>
      <h1 className={admin.h1}>Products</h1>
      <p className={admin.sub}>Products you can tag in photos. Guests tap a product tag to open its page on padre65.com.</p>

      <div className={admin.toolbar}>
        <button
          className={`${styles.btn} ${admin.mini}`}
          disabled={busy}
          title="Adds any product on padre65.com that isn’t listed here yet. Products already here are left as they are."
          onClick={async () => {
            setBusy(true);
            setNotice("");
            try {
              const r = await api<{ added: number; seen: number }>("/event/api/admin/products/import", { body: {} });
              setNotice(r.added ? `${r.added} new product(s) added from padre65.com.` : "Already up to date with padre65.com.");
              await load();
            } catch (err) {
              setNotice(err instanceof ApiError ? err.message : "Couldn’t import.");
            } finally {
              setBusy(false);
            }
          }}
        >
          Import new products from padre65.com
        </button>
        {busy && <Loader label="Working" />}
      </div>

      <form
        className={admin.panel}
        onSubmit={(e) => {
          e.preventDefault();
          save({ ...form, id: form.id || slug(form.name) });
        }}
      >
        <h2 className={styles.sectionTitle}>{editing ? "Edit product" : "Add a product"}</h2>
        <div className={admin.grid2}>
          <label className={styles.field}>
            <span className={styles.label}>Name</span>
            <input className={styles.input} style={{ minHeight: 40, fontSize: 15 }} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={120} />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Link on padre65.com</span>
            <input className={styles.input} style={{ minHeight: 40, fontSize: 15 }} type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} required />
          </label>
        </div>
        <label className={admin.small}>
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Available for tagging
        </label>
        <div className={styles.row}>
          <button className={`${styles.btn} ${styles.btnPrimary} ${admin.mini}`} disabled={busy}>
            Save
          </button>
          {editing && (
            <button
              type="button"
              className={`${styles.btn} ${admin.mini}`}
              onClick={() => {
                setForm(EMPTY);
                setEditing(false);
              }}
            >
              Cancel
            </button>
          )}
          {notice && <span className={admin.small} role="status">{notice}</span>}
        </div>
      </form>

      {list && list.length > 0 && (
        <div className={admin.toolbar}>
          <input
            className={`${styles.input} ${admin.search}`}
            style={{ minHeight: 40, fontSize: 15 }}
            type="search"
            placeholder="Search products"
            value={find}
            onChange={(e) => setFind(e.target.value)}
            aria-label="Search products"
          />
          <span className={admin.small}>{shown.length} of {list.length}</span>
        </div>
      )}
      {!list && <Loader label="Loading products" />}
      {list && list.length > 0 && (
        <div className={admin.tableWrap}>
          <table className={admin.table}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Link</th>
                <th>Tagged in</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>
                    <a className={styles.linkBtn} style={{ minHeight: 0 }} href={p.url} target="_blank" rel="noopener noreferrer">
                      {p.url.replace(/^https:\/\/(www\.)?/, "")}
                    </a>
                  </td>
                  <td className={admin.mono}>{p.tags}</td>
                  <td>{p.active ? <span className={`${admin.badge} ${admin.badgeOk}`}>available</span> : <span className={admin.badge}>hidden</span>}</td>
                  <td>
                    <button
                      className={`${styles.btn} ${admin.mini}`}
                      onClick={() => {
                        setForm({ id: p.id, name: p.name, url: p.url, active: p.active });
                        setEditing(true);
                      }}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
