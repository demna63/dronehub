// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../../contexts/LanguageContext';
import { ToastProvider } from '../../contexts/ToastContext';
import type { LearnBuild } from '../../types';
import type { BuildSpecV1 } from '../../contracts/buildSpec';

const svc = vi.hoisted(() => ({ getBuild: vi.fn(), deleteBuild: vi.fn(), readBuildTune: vi.fn() }));
vi.mock('../../services/buildsService', () => svc);
vi.mock('../../hooks/usePilotNames', () => ({ usePilotNames: () => ({}) }));
vi.mock('../../hooks/useIsModerator', () => ({ useIsModerator: () => false }));

import TuneViewer from './TuneViewer';
import ToolDeepLinks from './ToolDeepLinks';
import BuildPage from './BuildPage';

const spec: BuildSpecV1 = {
  v: 1, firmware: 'betaflight', firmwareVersion: '4.5.1', frame: { sizeInch: 5, type: 'freestyle' }, motor: { stator: '2207', kv: 1950 },
  prop: { diameterInch: 5.1, pitch: 3.6, blades: 3 }, battery: { cells: 6 }, fc: {}, esc: {}, vtx: {},
};
const build: LearnBuild = {
  id: 'b1', ownerUid: 'alice', title: 'Apex 5', lang: 'en', visibility: 'public', status: 'published', spec,
  photos: ['https://x/1.jpg'],
  parts: [{ category: 'vtx', brand: 'TBS', model: 'Unify' }, { category: 'frame', brand: 'ImpulseRC', model: 'Apex' }],
  tunes: [{ kind: 'pid-cli', storagePath: 'builds/alice/b1/tunes/1.txt', firmwareVersion: '4.5.1', createdAt: 1 }],
};

const wrap = (ui: React.ReactElement, path = '/') => render(
  <LanguageProvider><ToastProvider><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></ToastProvider></LanguageProvider>,
);

beforeEach(() => { window.localStorage.setItem('dhg_language', 'en'); });
afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe('TuneViewer', () => {
  it('shows HTML/script in a tune as inert text (XSS)', async () => {
    const evil = '# Betaflight / X 4.5.1\n<script>window.__pwned = 1</script>\n<img src=x onerror="window.__pwned=2">';
    const { container } = wrap(<TuneViewer build={build} tune={build.tunes![0]} loadText={async () => evil} />);
    fireEvent.click(screen.getByRole('button', { name: /PID \/ CLI/ }));
    const pre = await screen.findByTestId('tune-text');
    expect(pre.textContent).toBe(evil);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });
});

describe('ToolDeepLinks', () => {
  it('renders nothing while both flags are off', () => {
    const { container } = wrap(<ToolDeepLinks spec={spec} flags={{ pid: false, vtx: false }} />);
    expect(container.querySelector('a')).toBeNull();
  });

  it('links to the tools with #build= when enabled', () => {
    wrap(<ToolDeepLinks spec={spec} flags={{ pid: true, vtx: true }} />);
    expect(screen.getByRole('link', { name: /PID calculator/ }).getAttribute('href')).toMatch(/^https:\/\/pid-dronehub\.ge\/#build=[A-Za-z0-9_-]+$/);
    expect(screen.getByRole('link', { name: /VTX generator/ }).getAttribute('href')).toMatch(/^https:\/\/vtx-dronehub\.web\.app\/#build=/);
  });

  it('adds &return= to the build page for both tools', () => {
    wrap(<ToolDeepLinks spec={spec} buildId="b 1" flags={{ pid: true, vtx: true }} />);
    const pid = screen.getByRole('link', { name: /PID calculator/ }).getAttribute('href')!;
    expect(pid).toMatch(/^https:\/\/pid-dronehub\.ge\/#build=[A-Za-z0-9_-]+&return=/);
    const ret = decodeURIComponent(/&return=([^&]*)$/.exec(pid)![1]);
    expect(ret).toBe('https://dronehub.ge/builds/b%201');
    expect(new URL(ret).origin).toBe('https://dronehub.ge');
    const vtx = screen.getByRole('link', { name: /VTX generator/ }).getAttribute('href')!;
    expect(vtx).toMatch(/^https:\/\/vtx-dronehub\.web\.app\/#build=[A-Za-z0-9_-]+&return=/);
    expect(decodeURIComponent(/&return=([^&]*)$/.exec(vtx)![1])).toBe('https://dronehub.ge/builds/b%201');
  });

  it('ships both tool links on', async () => {
    const { FEATURE_FLAGS } = await import('../../config/featureFlags');
    expect(FEATURE_FLAGS).toEqual({ buildSpecDeepLinkPid: true, buildSpecDeepLinkVtx: true });
  });
});

describe('BuildPage', () => {
  const renderPage = (me: string | null) => wrap(
    <Routes><Route path="/builds/:buildId" element={<BuildPage currentUser={me ? ({ id: me } as never) : null} />} /></Routes>, '/builds/b1',
  );

  it('shows the spec, parts in taxonomy order and the language of the original', async () => {
    svc.getBuild.mockResolvedValue(build);
    renderPage(null);
    expect(await screen.findByRole('heading', { name: 'Apex 5' })).toHaveAttribute('lang', 'en');
    expect(screen.getByText('2207 · 1950 KV')).toBeInTheDocument();
    const cats = screen.getAllByRole('term').map((el) => el.textContent);
    expect(cats).toEqual(['Frame', 'VTX']);
    expect(screen.queryByRole('link', { name: 'Edit build' })).toBeNull();
  });

  it('the owner gets edit and a two-step delete', async () => {
    svc.getBuild.mockResolvedValue(build);
    svc.deleteBuild.mockResolvedValue(undefined);
    renderPage('alice');
    expect(await screen.findByRole('link', { name: 'Edit build' })).toHaveAttribute('href', '/builds/b1/edit');
    fireEvent.click(screen.getByRole('button', { name: 'Delete build' }));
    expect(svc.deleteBuild).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(svc.deleteBuild).toHaveBeenCalledWith('b1'));
  });

  it('a missing or hidden build is a 404', async () => {
    svc.getBuild.mockResolvedValue(null);
    renderPage(null);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Apex 5' })).toBeNull());
  });
});
