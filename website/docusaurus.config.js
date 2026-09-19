// Docusaurus configuration for the workspace documentation site.
//
// Deployment-specific values come from environment variables so the repository
// never hardcodes an owner, organization, or hosting URL:
//   DOCS_SITE_URL  - site origin (default http://localhost:3000)
//   DOCS_BASE_URL  - path the site is served under (default "/"; a trailing
//                    slash is added when missing)
//   DOCS_REPO_URL  - optional repository URL; enables "Edit this page" links
//                    and the repository navbar link when set
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { themes as prismThemes } from 'prism-react-renderer';

const websiteDir = dirname(fileURLToPath(import.meta.url));

function normalizeBaseUrl(value) {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

const siteUrl = process.env.DOCS_SITE_URL?.trim() || 'http://localhost:3000';
const baseUrl = normalizeBaseUrl(process.env.DOCS_BASE_URL);
const repoUrl = process.env.DOCS_REPO_URL?.trim().replace(/\/+$/, '') || undefined;

// Generated catalog pages record their canonical source (for example a
// registry SKILL.md) in this map so edit links point at the file a contributor
// should actually change. The file is produced by scripts/sync-docs.mjs and is
// optional: when it is absent every page links to its own source file.
function loadEditSources() {
  const file = join(websiteDir, 'generated', 'edit-sources.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Could not parse ${file}: ${error.message}`, { cause: error });
  }
}

const editSources = loadEditSources();

function editUrl({ docPath }) {
  const target = editSources[docPath] ?? `website/docs/${docPath}`;
  return `${repoUrl}/edit/main/${target}`;
}

const navbarItems = [
  { type: 'docSidebar', sidebarId: 'docs', position: 'left', label: 'Docs' },
  { type: 'docSidebar', sidebarId: 'memory', position: 'left', label: 'Project Memory' },
  { type: 'docSidebar', sidebarId: 'catalog', position: 'left', label: 'Catalog' },
  { type: 'docSidebar', sidebarId: 'reference', position: 'left', label: 'Reference' },
];

if (repoUrl) {
  navbarItems.push({ href: repoUrl, label: 'Repository', position: 'right' });
}

// Footer columns mirror the four navbar sections. `to` values are site routes;
// Docusaurus prefixes the base URL and fails the build if one is broken.
const footerLinks = [
  {
    title: 'Docs',
    items: [
      { label: 'Getting Started', to: '/getting-started' },
      { label: 'Guides', to: '/guides' },
      { label: 'Contributing', to: '/contributing' },
      { label: 'Changelog', to: '/changelog' },
    ],
  },
  {
    title: 'Project Memory',
    items: [
      { label: 'Overview', to: '/project-memory' },
      { label: 'Quickstart', to: '/project-memory/quickstart' },
      { label: 'Troubleshooting', to: '/project-memory/troubleshooting' },
    ],
  },
  {
    title: 'Catalog',
    items: [
      { label: 'Overview', to: '/catalog' },
      { label: 'Skills', to: '/catalog/skills' },
      { label: 'References', to: '/catalog/references' },
    ],
  },
  {
    title: 'Reference',
    items: [
      { label: 'Overview', to: '/reference' },
      { label: 'Engineering rules', to: '/reference/rules' },
      { label: 'Memory configuration', to: '/reference/memory-config' },
    ],
  },
];

if (repoUrl) {
  footerLinks.push({ title: 'Source', items: [{ label: 'Repository', href: repoUrl }] });
}

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'Agentic Engineering Workspace',
  tagline: 'Reusable engineering standards, skills, and rules for AI-assisted development',
  url: siteUrl,
  baseUrl,
  trailingSlash: false,

  onBrokenLinks: 'throw',
  onBrokenAnchors: 'throw',

  markdown: {
    // .md files are parsed as CommonMark, .mdx files as MDX.
    format: 'detect',
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: 'throw',
      onBrokenMarkdownImages: 'throw',
    },
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          routeBasePath: '/',
          sidebarPath: './sidebars.js',
          editUrl: repoUrl ? editUrl : undefined,
        },
        blog: false,
        pages: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      }),
    ],
  ],

  themes: [
    '@docusaurus/theme-mermaid',
    [
      '@easyops-cn/docusaurus-search-local',
      /** @type {import('@easyops-cn/docusaurus-search-local').PluginOptions} */
      ({
        hashed: true,
        indexBlog: false,
        indexPages: false,
        docsRouteBasePath: '/',
        language: ['en'],
        highlightSearchTermsOnTargetPage: true,
        explicitSearchResultPath: true,
        // The long-form design plan stays published but would drown out
        // task-oriented pages in search results.
        ignoreFiles: [/project-memory\/design\/project-memory-system-plan/],
      }),
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      colorMode: {
        respectPrefersColorScheme: true,
      },
      navbar: {
        title: 'Agentic Workspace',
        logo: {
          alt: 'Agentic Workspace logo',
          src: 'img/logo.svg',
        },
        items: navbarItems,
      },
      footer: {
        style: 'dark',
        links: footerLinks,
        copyright: 'Agentic Engineering Workspace documentation.',
      },
      prism: {
        theme: prismThemes.github,
        darkTheme: prismThemes.dracula,
        additionalLanguages: ['bash', 'powershell', 'toml', 'diff'],
      },
    }),
};

export default config;
