document.addEventListener("DOMContentLoaded", () => {
  const token = localStorage.getItem("token"),
    me = JSON.parse(localStorage.getItem("user") || "null");
  if (!token || !me) {
    location.href = "login.html";
    return;
  }
  const $ = (s) => document.querySelector(s),
    root = $(".inbox"),
    threads = $("#threads"),
    peer = $("#peer"),
    log = $("#historyList"),
    form = $("#composer"),
    input = $("#composer textarea"),
    search = $("#findChat");
  let all = [],
    active = null,
    serial = 0,
    revision = 0,
    previous = "",
    busy = false;
  const drafts = new Map();
  const clock = (t) =>
    new Date(t).toLocaleTimeString("ar-EG", {
      hour: "2-digit",
      minute: "2-digit",
    });
  async function request(path, body) {
    const res = await fetch(API_BASE_URL + "/messages/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (res.status === 401) location.href = "login.html";
    const json = await res.json();
    if (!res.ok || !json.success) throw Error();
    return json.data;
  }
  function node(tag, value, cls = "") {
    const el = document.createElement(tag);
    el.textContent = value;
    el.className = cls;
    return el;
  }
  function draw() {
    const query = search.value.trim().toLowerCase();
    const count = all.reduce((n, c) => n + Number(c.unread_count || 0), 0);
    $("#total").hidden = !count;
    $("#total").textContent = count;
    threads.replaceChildren();
    for (const c of all) {
      if (!(c.user_name + " " + c.last_message).toLowerCase().includes(query))
        continue;
      const btn = node("button", ""),
        id = Number(c.conversation_user_id);
      btn.classList.toggle("chosen", active?.id === id);
      btn.append(
        node("b", c.user_name[0], "initial"),
        node("strong", c.user_name),
        node("small", clock(c.last_message_time)),
        node("span", c.last_message),
      );
      if (+c.unread_count) btn.append(node("b", c.unread_count, "counter"));
      btn.onclick = () => openChat(id, c.user_name);
      threads.append(btn);
    }
    if (!threads.children.length) {
      threads.append(
        node("p", query ? "ما في نتائج لهذا البحث" : "ما عندك محادثات بعد"),
      );
      if (!query) {
        const a = node("a", "تصفّح الكتب ←");
        a.href = "marketplace.html";
        threads.append(a);
      }
    }
  }
  async function load() {
    const n = ++revision;
    try {
      const rows = await request("conversations");
      if (n !== revision) return;
      rows.sort(
        (a, b) =>
          Date.parse(b.last_message_time) - Date.parse(a.last_message_time),
      );
      if (JSON.stringify(rows) !== JSON.stringify(all) || !rows.length) {
        all = rows;
        draw();
      }
    } catch {
      if (!all.length)
        threads.textContent = "تعذّر تحميل المحادثات، سنحاول مجددًا.";
    }
  }
  async function refresh() {
    if (!active) return;
    const n = ++serial;
    try {
      const rows = await request("conversation?user_id=" + active.id);
      if (n !== serial) return;
      const key = JSON.stringify(rows);
      if (key === previous) return;
      const bottom =
        !previous || log.scrollHeight - log.clientHeight - log.scrollTop < 64;
      previous = key;
      log.replaceChildren();
      let day = "";
      if (!rows.length)
        log.append(node("p", "ابدأ المحادثة بالسؤال عن الكتاب."));
      for (const m of rows) {
        const date = new Date(m.created_at).toLocaleDateString("ar-EG", {
          day: "numeric",
          month: "long",
          year: "numeric",
        });
        if (day !== date) {
          day = date;
          log.append(node("p", day));
        }
        const bubble = node(
          "article",
          "",
          +me.id === +m.sender_id ? "mine" : "theirs",
        );
        const text = node("div", m.message);
        text.dir = "auto";
        bubble.append(text, node("small", clock(m.created_at)));
        log.append(bubble);
      }
      if (bottom) log.scrollTop = log.scrollHeight;
      window.refreshNavUnreadBadge?.();
      await load();
    } catch {
      if (n === serial && !previous)
        log.textContent = "تعذّر تحميل الرسائل، سنحاول مجددًا.";
    }
  }
  function openChat(id, name, book = null) {
    if (active) drafts.set(active.id, input.value);
    active = id ? { id, book } : null;
    serial++;
    previous = "";
    input.value = drafts.get(id) || "";
    root.classList.toggle("reading", !!id);
    $("#welcome").hidden = !!id;
    form.hidden = peer.hidden = log.hidden = !id;
    draw();
    if (!id) return;
    peer.querySelector("h2").textContent = name;
    peer.querySelector("b").textContent = name[0];
    log.textContent = "جارٍ التحميل…";
    refresh();
  }
  $("#returnChat").onclick = () => openChat(null);
  search.oninput = draw;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const message = input.value.trim(),
      target = active;
    if (!message || busy || !target) return;
    busy = true;
    form.querySelector("button").disabled = true;
    try {
      await request("send", {
        message,
        receiver_id: target.id,
        book_id: target.book,
      });
      if (active?.id === target.id) {
        if (input.value.trim() === message) input.value = "";
        previous = "";
        await refresh();
      } else if (drafts.get(target.id)?.trim() === message)
        drafts.delete(target.id);
    } catch {
      showToast("تعذّر الإرسال. رسالتك محفوظة هنا، حاول مجددًا.", "error");
    } finally {
      busy = false;
      form.querySelector("button").disabled = false;
    }
  };
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  };
  load();
  const id = Number(sessionStorage.getItem("selectedUserId"));
  if (id) {
    openChat(
      id,
      sessionStorage.getItem("selectedUserName") || "طالب",
      sessionStorage.getItem("selectedBookId"),
    );
    for (const k of ["UserId", "UserName", "BookId", "UserEmail"])
      sessionStorage.removeItem("selected" + k);
  }
  setInterval(() => {
    if (!document.hidden && !busy) {
      load();
      refresh();
    }
  }, 8000);
});
