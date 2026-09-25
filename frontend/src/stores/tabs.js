import { defineStore } from 'pinia';

export const useTabsStore = defineStore('tabs', {
  state: () => ({
    tabs: [{ title: '待办工作台', path: '/tasks', closable: false }],
    activeTab: '/tasks',
  }),
  actions: {
    addTab(route) {
      if (!route || !route.path || route.path === '/login' || route.path === '/404') return;

      const title = route.meta?.title || route.name || '工作页';
      const path = route.fullPath || route.path;
      this.activeTab = path;

      const exists = this.tabs.find((t) => t.path === path);
      if (!exists) {
        // 最多保留 12 个多页签，避免过多占用屏幕空间
        if (this.tabs.length >= 12) {
          const firstClosableIndex = this.tabs.findIndex((t) => t.closable !== false);
          if (firstClosableIndex > -1) {
            this.tabs.splice(firstClosableIndex, 1);
          }
        }
        this.tabs.push({
          title,
          path,
          closable: path !== '/tasks',
        });
      }
    },
    removeTab(path, router) {
      const index = this.tabs.findIndex((t) => t.path === path);
      if (index === -1) return;

      const isCurrent = this.activeTab === path;
      this.tabs.splice(index, 1);

      if (isCurrent && this.tabs.length > 0) {
        // 优先激活前一个，若没有则激活后一个
        const nextTab = this.tabs[index - 1] || this.tabs[index] || this.tabs[0];
        this.activeTab = nextTab.path;
        if (router) router.push(nextTab.path);
      }
    },
    closeOthers(path, router) {
      this.tabs = this.tabs.filter((t) => t.path === path || t.closable === false);
      this.activeTab = path;
      if (router) router.push(path);
    },
    closeAll(router) {
      this.tabs = this.tabs.filter((t) => t.closable === false);
      const target = this.tabs[0]?.path || '/tasks';
      this.activeTab = target;
      if (router) router.push(target);
    },
  },
});
