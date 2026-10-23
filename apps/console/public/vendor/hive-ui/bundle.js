/* @ds-bundle: {"format":4,"namespace":"HiveUI","components":[{"name":"Button"},{"name":"Badge"},{"name":"Card"},{"name":"Input"},{"name":"Alert"},{"name":"CodeBlock"},{"name":"FindingCard"},{"name":"JobSteps"},{"name":"ActivityTimeline"},{"name":"RunLog"},{"name":"ApprovalGate"}]} */
/* Vendorizado do design system HIVE (artifact); não editar à mão. */
(function () {
  var React = window.React;
  var h = React.createElement;

  function cx() {
    return Array.prototype.slice.call(arguments).filter(Boolean).join(" ");
  }

  /* Small shapes: severity is told by shape and word, never by colour alone. */
  var SHAPES = {
    critical: h("path", { d: "M5 0 10 5 5 10 0 5z" }),
    high: h("path", { d: "M5 0 10 9H0z" }),
    medium: h("circle", { cx: 5, cy: 5, r: 4.5 }),
    low: h("path", { d: "M5 0a5 5 0 1 0 0 10A5 5 0 0 0 5 0Zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z", fillRule: "evenodd" }),
    success: h("path", { d: "M1 5.2 3.8 8 9 2l-1.2-1L3.7 5.6 2.1 4.1z" })
  };

  function ShapeIcon(props) {
    var shape = SHAPES[props.tone];
    if (!shape) return null;
    return h("svg", { viewBox: "0 0 10 10", "aria-hidden": "true" }, shape);
  }

  function Button(props) {
    var variant = props.variant || "primary";
    var size = props.size || "md";
    var rest = Object.assign({}, props);
    ["variant", "size", "loading", "leadingIcon", "className", "children"].forEach(function (k) { delete rest[k]; });
    return h(
      "button",
      Object.assign({ type: "button" }, rest, {
        disabled: props.disabled || props.loading,
        "aria-busy": props.loading ? "true" : undefined,
        className: cx("hv-btn", "hv-btn--" + variant, size !== "md" && "hv-btn--" + size, props.className)
      }),
      props.loading ? h("span", { className: "hv-btn__spin", "aria-hidden": "true" }) : props.leadingIcon,
      props.children
    );
  }

  function Badge(props) {
    var tone = props.tone || "neutral";
    return h(
      "span",
      { className: cx("hv-badge", tone !== "neutral" && "hv-badge--" + tone, props.className) },
      h(ShapeIcon, { tone: tone }),
      props.children
    );
  }

  function Card(props) {
    return h(
      "section",
      { className: cx("hv-card", props.raised && "hv-card--raised", props.className) },
      (props.title || props.actions) &&
        h("header", { className: "hv-card__head" },
          props.title ? h("h3", { className: "hv-card__title" }, props.title) : h("span"),
          props.actions),
      props.children
    );
  }

  function Input(props) {
    var rest = Object.assign({}, props);
    ["label", "hint", "error", "mono", "className", "id"].forEach(function (k) { delete rest[k]; });
    var id = props.id || "hv-" + String(props.label || "field").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    var describedBy = props.error ? id + "-error" : props.hint ? id + "-hint" : undefined;
    return h(
      "div",
      { className: cx("hv-field", props.className) },
      props.label && h("label", { className: "hv-field__label", htmlFor: id }, props.label),
      h("input", Object.assign({}, rest, {
        id: id,
        className: cx("hv-field__input", props.mono && "hv-field__input--mono"),
        "aria-invalid": props.error ? "true" : undefined,
        "aria-describedby": describedBy
      })),
      props.error
        ? h("span", { id: id + "-error", className: "hv-field__error", role: "alert" }, props.error)
        : props.hint && h("span", { id: id + "-hint", className: "hv-field__hint" }, props.hint)
    );
  }

  var ALERT_ICONS = {
    info: h("path", { d: "M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm-1 7h2v5H7V7Zm0-3h2v2H7V4Z", fillRule: "evenodd" }),
    success: h("path", { d: "M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm3.7 5.3-4.4 5.4-2.9-2.6 1.2-1.3 1.5 1.3 3.1-3.8 1.5 1Z", fillRule: "evenodd" }),
    warning: h("path", { d: "M8 0 16 14H0L8 0Zm-1 5v4h2V5H7Zm0 5v2h2v-2H7Z", fillRule: "evenodd" }),
    danger: h("path", { d: "M8 0 16 8 8 16 0 8 8 0Zm-1 4v5h2V4H7Zm0 6v2h2v-2H7Z", fillRule: "evenodd" })
  };

  function Alert(props) {
    var tone = props.tone || "info";
    return h(
      "div",
      { className: cx("hv-alert", tone !== "info" && "hv-alert--" + tone, props.className), role: tone === "danger" || tone === "warning" ? "alert" : "status" },
      h("svg", { className: "hv-alert__icon", viewBox: "0 0 16 16", "aria-hidden": "true" }, ALERT_ICONS[tone]),
      h("div", null,
        props.title && h("p", { className: "hv-alert__title" }, props.title),
        h("p", { className: "hv-alert__body" }, props.children))
    );
  }

  /* Keeps the first and last characters so the owner can find the credential; the value never travels. */
  function maskSecret(value, head, tail) {
    head = head == null ? 4 : head;
    tail = tail == null ? 2 : tail;
    var s = String(value);
    if (s.length <= head + tail + 4) return new Array(s.length + 1).join("•");
    return s.slice(0, head) + new Array(Math.max(6, s.length - head - tail) + 1).join("•") + s.slice(s.length - tail);
  }

  function CodeBlock(props) {
    var start = props.startLine || 1;
    var lines = String(props.children == null ? "" : props.children).split("\n");
    return h(
      "div",
      { className: cx("hv-code", props.className) },
      (props.file || props.masked) &&
        h("div", { className: "hv-code__head" },
          h("span", null, props.file ? props.file + (props.startLine ? ":" + props.startLine : "") : ""),
          props.masked && h(Badge, { tone: "success" }, "Evidence masked")),
      h("pre", { className: "hv-code__pre" },
        lines.map(function (text, i) {
          var no = start + i;
          return h("div", { key: i, className: cx("hv-code__line", props.highlight === no && "hv-code__line--mark") },
            h("span", { className: "hv-code__no" }, no),
            h("span", { className: "hv-code__text" }, text));
        }))
    );
  }

  var SEVERITY_LABEL = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
  var CONFIDENCE_LABEL = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

  function FindingCard(props) {
    var sev = props.severity || "medium";
    return h(
      Card,
      { className: cx("hv-finding", props.className) },
      h("div", { className: "hv-finding__meta" },
        h(Badge, { tone: sev }, SEVERITY_LABEL[sev] || sev),
        props.id && h("span", null, props.id),
        props.source && h("span", null, props.source),
        props.confidence && h("span", null, CONFIDENCE_LABEL[props.confidence] || props.confidence)),
      h("h3", { className: "hv-finding__title" }, props.title),
      props.file && h("div", { className: "hv-finding__where" }, props.file + (props.line ? ":" + props.line : "")),
      props.evidence && h(CodeBlock, { startLine: props.line, highlight: props.line, masked: props.masked }, props.evidence),
      props.impact && h("div", null, h("p", { className: "hv-finding__label" }, "Impact"), h("p", { className: "hv-finding__text" }, props.impact)),
      props.fix && h("div", null, h("p", { className: "hv-finding__label" }, "Proposed fix"), h("p", { className: "hv-finding__text" }, props.fix)),
      props.actions && h("div", { className: "hv-finding__foot" }, props.actions)
    );
  }

  var STATE_LABEL = { done: "Done", active: "Running", pending: "Waiting", gate: "Waiting for approval" };
  var CHECK = h("svg", { viewBox: "0 0 14 14", "aria-hidden": "true" }, h("path", { d: "M5.2 10.3 2 7.1l1.2-1.2 2 2 5.6-5.6L12 3.5l-6.8 6.8Z" }));

  function JobSteps(props) {
    return h(
      "ol",
      { className: cx("hv-steps", props.className), "aria-label": props.label || "Scan steps" },
      (props.steps || []).map(function (step, i) {
        var state = step.status || "pending";
        var content = state === "done" ? CHECK : state === "gate" ? "!" : i + 1;
        return h("li", { key: i, className: "hv-step", "aria-current": state === "active" ? "step" : undefined },
          h("span", { className: "hv-hex hv-hex--" + state, "aria-hidden": "true" }, h("span", { className: "hv-hex__in" }, content)),
          h("span", null,
            h("span", { className: "hv-step__label" }, step.label),
            h("span", { className: "hv-step__state" }, STATE_LABEL[state])));
      })
    );
  }

  var KIND_LABEL = { scan: "Scan", read: "Read", analysis: "Analysis", fix: "Fix", command: "Command" };

  function ActivityTimeline(props) {
    return h(
      "ol",
      { className: cx("hv-tl", props.className), "aria-label": props.label || "Job activity" },
      (props.steps || []).map(function (step, i) {
        var state = step.status || "pending";
        var items = step.items || [];
        var open = state === "active" || state === "gate";
        var head = h("span", { className: "hv-tl__head" },
          h("span", { className: "hv-hex hv-hex--" + state, "aria-hidden": "true" },
            h("span", { className: "hv-hex__in" }, state === "done" ? CHECK : state === "gate" ? "!" : i + 1)),
          h("span", { className: "hv-tl__label" }, step.label),
          h("span", { className: "hv-tl__state" }, STATE_LABEL[state]),
          items.length ? h("span", { className: "hv-tl__count" }, items.length + (items.length === 1 ? " action" : " actions")) : null);
        return h("li", { key: i, className: cx("hv-tl__step", "hv-tl__step--" + state), "aria-current": state === "active" ? "step" : undefined },
          items.length
            ? h("details", { open: open },
                h("summary", { className: "hv-tl__sum" }, head),
                h("ul", { className: "hv-tl__items" }, items.map(function (it, j) {
                  return h("li", { key: j, className: "hv-tl__item" },
                    h("span", { className: "hv-tl__kind" }, KIND_LABEL[it.kind] || it.kind),
                    h("span", { className: "hv-tl__title" }, it.title),
                    it.detail && h("span", { className: "hv-tl__detail" }, it.detail),
                    it.time && h("span", { className: "hv-tl__time" }, it.time));
                })))
            : h("div", { className: "hv-tl__sum hv-tl__sum--static" }, head));
      })
    );
  }

  var LEVEL_LABEL = { info: "INFO", warn: "WARN", error: "ERR" };

  function RunLog(props) {
    var title = props.title || "Run log";
    return h(
      "div",
      { className: cx("hv-log", props.className) },
      h("div", { className: "hv-log__head" },
        h("span", null, title),
        h("span", { className: "hv-log__flags" },
          props.live && h(Badge, { tone: "low" }, "Live"),
          h(Badge, null, "Read-only"))),
      h("div", { className: "hv-log__body", role: props.live ? "log" : "region", "aria-label": title, tabIndex: 0 },
        (props.lines || []).map(function (l, i) {
          var level = l.level || "info";
          return h("div", { key: i, className: "hv-log__line hv-log__line--" + level },
            h("span", { className: "hv-log__time" }, l.time || ""),
            h("span", { className: "hv-log__level" }, LEVEL_LABEL[level] || level),
            h("span", { className: "hv-log__text" }, l.text));
        }))
    );
  }

  function ApprovalGate(props) {
    return h(
      Card,
      { raised: true, className: cx("hv-gate", props.className) },
      props.gate && h("span", { className: "hv-gate__kicker" }, props.gate),
      h("h3", { className: "hv-gate__title" }, props.title),
      props.children && h("div", { className: "hv-gate__body" }, props.children),
      h("div", { className: "hv-gate__foot" },
        h(Button, { variant: "secondary", onClick: props.onReject }, props.rejectLabel || "Cancel"),
        h(Button, { variant: "primary", onClick: props.onApprove }, props.approveLabel || "Approve"))
    );
  }

  window.HiveUI = {
    Button: Button, Badge: Badge, Card: Card, Input: Input, Alert: Alert,
    CodeBlock: CodeBlock, FindingCard: FindingCard, JobSteps: JobSteps, ActivityTimeline: ActivityTimeline, RunLog: RunLog, ApprovalGate: ApprovalGate,
    maskSecret: maskSecret
  };
})();
