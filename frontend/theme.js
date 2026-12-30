/**
 * theme.js – Global theme provider (light / dark)
 * Apply before paint via inline script in <head>, and expose toggle API.
 */
(function () {
    'use strict';

    var STORAGE_KEY = 'hu-theme';

    function getPreferred() {
        try {
            var saved = localStorage.getItem(STORAGE_KEY);
            if (saved === 'light' || saved === 'dark') return saved;
        } catch (e) { /* ignore */ }
        if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
            return 'dark';
        }
        return 'light';
    }

    function applyTheme(theme,remember=true) {
        var t = theme === 'dark' ? 'dark' : 'light';
        document.documentElement.setAttribute('data-theme', t);
        document.documentElement.style.colorScheme = t;
        if(remember) try { localStorage.setItem(STORAGE_KEY, t); } catch (e) { /* ignore */ }
        syncToggleButtons(t);
        window.dispatchEvent(new CustomEvent('themechange', { detail: { theme: t } }));
    }

    function syncToggleButtons(theme) {
        document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
            btn.setAttribute('aria-label', theme === 'dark' ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع الداكن');
            btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
            btn.classList.toggle('is-dark', theme === 'dark');
        });
    }

    function toggleTheme() {
        var current = document.documentElement.getAttribute('data-theme') || 'light';
        applyTheme(current === 'dark' ? 'light' : 'dark');
    }

    // Apply immediately (also safe if script is in head)
    applyTheme(getPreferred(),false);
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change',()=>applyTheme(getPreferred(),false));

    window.HUTheme = {
        get: function () { return document.documentElement.getAttribute('data-theme') || 'light'; },
        set: applyTheme,
        toggle: toggleTheme,
    };

    window.toggleTheme = toggleTheme;

    document.addEventListener('DOMContentLoaded', function () {
        syncToggleButtons(window.HUTheme.get());
        document.querySelectorAll('[data-theme-toggle]').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                toggleTheme();
            });
        });
    });
})();
