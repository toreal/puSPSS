# puStat R runtime — 所有統計計算與繪圖皆在此層進行，前端不做任何統計計算。
# 由計算介面 (src/engine) 於 R 啟動後載入。

.pu <- new.env()
.pu$raw <- list()      # id -> 原始向量 (numeric 或 character)
.pu$filter <- NULL     # logical 向量或 NULL
.pu$meta <- list()     # name -> 變數定義
.pu$split <- character(0)  # 分割檔案：分組變數名稱
.pu$split_mode <- "separate"  # separate：依群組組織輸出；compare：比較群組（同一張表）
.pu$weight <- NULL     # 加權觀察值：加權變數名稱或 NULL
.pu$row_note <- NULL   # 最近一次 pu_rows() 產生的提示代碼
.pu$cur_rows <- NULL   # 最近一次 pu_frame() 使用的原始列號

pu_json <- function(x) {
  as.character(jsonlite::toJSON(x, auto_unbox = TRUE, null = "null", na = "null", digits = NA, force = TRUE))
}

pu_init <- function() {
  # webR 無法 fork 子行程；psych 的平行分析須改為單核心。
  # webR 預設 expressions = 400，psych::omega 的巢狀呼叫會超過，故調高。
  options(mc.cores = 1, warn = 1, expressions = 1500)
  suppressPackageStartupMessages({
    loadNamespace("jmv")
    loadNamespace("ggplot2")
    loadNamespace("svglite")
  })
  pu_json(list(
    r = R.version.string,
    jmv = as.character(utils::packageVersion("jmv")),
    jmvcore = as.character(utils::packageVersion("jmvcore")),
    ggplot2 = as.character(utils::packageVersion("ggplot2"))
  ))
}

# ---- 資料同步 --------------------------------------------------------------

pu_set_col <- function(id, x) {
  .pu$raw[[id]] <- x
  invisible(NULL)
}

pu_drop_cols <- function(keep_json) {
  keep <- unlist(jsonlite::fromJSON(keep_json))
  for (id in setdiff(names(.pu$raw), keep)) .pu$raw[[id]] <- NULL
  invisible(NULL)
}

pu_set_meta <- function(meta_json) {
  meta <- jsonlite::fromJSON(meta_json, simplifyVector = FALSE)
  m <- list()
  for (v in meta$vars) m[[v$name]] <- v
  .pu$meta <- m
  invisible(NULL)
}

pu_set_filter <- function(x) {
  .pu$filter <- if (is.null(x)) NULL else as.logical(x)
  invisible(NULL)
}

# 依角色把一個變數轉成 R 向量。role: numeric | factor | auto
pu_column <- function(name, role = "auto") {
  v <- .pu$meta[[name]]
  if (is.null(v)) stop(sprintf("PU_NOVAR:%s", name), call. = FALSE)
  x <- .pu$raw[[v$id]]
  if (is.null(x)) stop(sprintf("PU_NOVAR:%s", name), call. = FALSE)
  miss <- unlist(v$missing)
  is_num <- identical(v$type, "numeric")
  if (is_num) {
    x <- as.numeric(x)
    x[is.nan(x)] <- NA
    if (length(miss)) x[x %in% suppressWarnings(as.numeric(miss))] <- NA
  } else {
    x <- as.character(x)
    x[!is.na(x) & trimws(x) == ""] <- NA
    if (length(miss)) x[x %in% as.character(miss)] <- NA
  }
  if (role == "auto") role <- if (is_num && !identical(v$measure, "nominal")) "numeric" else "factor"
  if (role == "numeric") {
    if (!is_num) stop(sprintf("PU_NOTNUM:%s", name), call. = FALSE)
    return(x)
  }
  vals <- sort(unique(x[!is.na(x)]))
  labs <- as.character(vals)
  for (vl in v$valueLabels) {
    i <- match(as.character(vl$value), as.character(vals))
    if (!is.na(i) && nzchar(vl$label)) labs[i] <- vl$label
  }
  factor(x, levels = vals, labels = make.unique(labs))
}

pu_set_case_opts <- function(json) {
  o <- jsonlite::fromJSON(json, simplifyVector = FALSE)
  .pu$split <- as.character(unlist(o$split))
  .pu$split_mode <- if (identical(o$splitMode, "compare")) "compare" else "separate"
  .pu$weight <- if (is.null(o$weight) || !nzchar(o$weight)) NULL else o$weight
  invisible(NULL)
}

pu_nrow <- function() if (length(.pu$raw)) length(.pu$raw[[1]]) else 0L

# 個別結果專用的觀察值設定（語法逐段生效時使用）：暫時取代全域的分割、加權與篩選；回傳原本的設定供還原
pu_scope_push <- function(sc) {
  old <- list(split = .pu$split, split_mode = .pu$split_mode, weight = .pu$weight, filter = .pu$filter)
  if (is.null(sc)) return(old)
  .pu$split <- as.character(unlist(sc$split))
  .pu$split_mode <- if (identical(sc$splitMode, "compare")) "compare" else "separate"
  .pu$weight <- if (is.null(sc$weight) || !nzchar(sc$weight)) NULL else sc$weight
  .pu$filter <- if (is.null(sc$filter)) NULL else as.logical(unlist(lapply(sc$filter, function(e) if (is.null(e)) NA else e)))
  old
}
pu_scope_pop <- function(old) {
  .pu$split <- old$split; .pu$split_mode <- old$split_mode; .pu$weight <- old$weight
  .pu$filter <- old$filter
  invisible(NULL)
}

# 角色為 auto 時實際採用的型別
pu_role <- function(name, role) {
  if (!identical(role, "auto")) return(role)
  v <- .pu$meta[[name]]
  if (!is.null(v) && identical(v$type, "numeric") && !identical(v$measure, "nominal")) "numeric" else "factor"
}

# 納入分析的原始列號：先套用篩選，再依加權變數把每一列重複「加權值」次（次數加權）。
# 加權值遺漏、為零或負數的觀察值不納入。
# 加權值不是整數時：
#   分析只用到類別變數（次數分配、交叉表、卡方、長條圖…）：先把各儲存格的加權次數加總再四捨五入，
#   與 SPSS CROSSTABS 的預設（ROUND CELL）相同；
#   其他分析：把每個觀察值的加權值四捨五入（jmv 不支援小數加權）。
pu_rows <- function(roles = NULL) {
  n <- pu_nrow()
  rows <- seq_len(n)
  .pu$row_note <- NULL
  if (!is.null(.pu$filter) && length(.pu$filter) == n) {
    keep <- .pu$filter
    keep[is.na(keep)] <- FALSE
    rows <- rows[keep]
  }
  if (!is.null(.pu$weight)) {
    w <- pu_column(.pu$weight, "numeric")[rows]
    ok <- !is.na(w) & w > 0
    frac <- any(ok & abs(w - floor(w + 0.5)) > 1e-8)
    cat_only <- length(roles) > 0 && all(vapply(names(roles), function(nm) identical(pu_role(nm, roles[[nm]]), "factor"), logical(1)))
    if (frac && cat_only) {
      keyvars <- unique(c(names(roles), .pu$split))
      parts <- lapply(keyvars, function(nm) { x <- as.integer(pu_column(nm, "factor"))[rows]; ifelse(is.na(x), "NA", as.character(x)) })
      key <- do.call(paste, c(parts, sep = "\r"))[ok]
      idx <- which(ok)
      first <- tapply(idx, key, min)
      tot <- tapply(w[ok], key, sum)[names(first)]
      o <- order(first)
      r <- floor(as.numeric(tot)[o] + 0.5)
      if (sum(r) > 1e6) stop("PU_WEIGHTBIG", call. = FALSE)
      rows <- rep(rows[as.integer(first)[o]], times = r)
      .pu$row_note <- "PU_WEIGHT_CELLS"
    } else {
      r <- floor(w + 0.5)
      ok <- ok & r > 0
      if (frac) .pu$row_note <- "PU_WEIGHT_ROUNDED"
      if (sum(r[ok]) > 1e6) stop("PU_WEIGHTBIG", call. = FALSE)
      rows <- rep(rows[ok], times = r[ok])
    }
  }
  rows
}

# roles: 具名 list，name -> role；rows: 納入的原始列號（可重複）
pu_frame <- function(roles, rows = pu_rows(roles)) {
  cols <- list()
  for (nm in names(roles)) cols[[nm]] <- pu_column(nm, roles[[nm]])
  n <- pu_nrow()
  df <- if (length(cols)) {
    structure(cols, class = "data.frame", row.names = seq_len(n))
  } else {
    data.frame(row.names = seq_len(n))
  }
  if (!identical(as.integer(rows), seq_len(n))) {
    df <- df[rows, , drop = FALSE]
    for (nm in names(df)) if (is.factor(df[[nm]])) df[[nm]] <- droplevels(df[[nm]])
    rownames(df) <- NULL
  }
  .pu$cur_rows <- rows
  df
}

# 分割檔案：回傳每一組的標題與列號；未設定分割時回傳 NULL。分組變數為遺漏值的觀察值不納入。
pu_split_groups <- function(rows) {
  if (!length(.pu$split)) return(NULL)
  fs <- lapply(.pu$split, function(nm) pu_column(nm, "factor")[rows])
  ok <- Reduce(`&`, lapply(fs, function(f) !is.na(f)))
  fs <- lapply(fs, function(f) droplevels(f[ok]))
  rows <- rows[ok]
  if (!length(rows)) stop("PU_SPLITEMPTY", call. = FALSE)
  key <- interaction(fs, drop = TRUE, lex.order = TRUE, sep = "\r")
  if (nlevels(key) > 50) stop("PU_SPLITMANY", call. = FALSE)
  lapply(levels(key), function(lv) {
    i <- which(key == lv)
    title <- paste(vapply(seq_along(fs), function(j) sprintf("%s = %s", .pu$split[j], as.character(fs[[j]][i[1]])), ""), collapse = "，")
    list(title = title, rows = rows[i], labs = vapply(fs, function(f) as.character(f[i[1]]), ""))
  })
}

`%||%` <- function(a, b) if (is.null(a)) b else a

# 「比較群組」：把各組的結果合併。欄位相同的表格併成一張（最前面加上分組變數的欄），
# 欄位不同的表格、圖表與文字則依組別分開列出。
# lists：每一組的 items；labs：每一組在各分組變數上的值；titles：每一組的標題
pu_compare_items <- function(lists, labs, titles) {
  keyof <- function(items) make.unique(vapply(items, function(x) paste(x$type, x$name, sep = ":"), ""))
  keys <- lapply(lists, keyof)
  out <- list()
  for (key in unique(unlist(keys))) {
    idx <- which(vapply(keys, function(k) key %in% k, logical(1)))
    parts <- lapply(idx, function(g) lists[[g]][[match(key, keys[[g]])]])
    first <- parts[[1]]
    sig <- function(t) paste(vapply(t$columns, function(c) paste(c$name, c$title, c$superTitle %||% "", sep = "\t"), ""), collapse = "\n")
    if (identical(first$type, "table") && length(unique(vapply(parts, sig, ""))) == 1) {
      lead <- lapply(seq_along(.pu$split), function(j) list(name = paste0("pu_split", j), title = .pu$split[j], superTitle = NULL, type = "text", format = "", combineBelow = TRUE))
      rows <- list()
      for (i in seq_along(parts)) {
        g <- idx[i]
        pr <- parts[[i]]$rows
        for (ri in seq_along(pr)) {
          pre <- lapply(labs[[g]], function(l) list(v = l))
          if (ri == 1 && i > 1) pre[[1]]$f <- 1
          rows[[length(rows) + 1]] <- c(pre, pr[[ri]])
        }
      }
      first$columns <- c(lead, first$columns)
      first$rows <- rows
      first$notes <- as.list(unique(unlist(lapply(parts, function(p) p$notes))))
      out[[length(out) + 1]] <- first
    } else if (identical(first$type, "group")) {
      sub <- pu_compare_items(lapply(parts, function(p) p$items), labs[idx], titles[idx])
      if (length(sub)) { first$items <- sub; out[[length(out) + 1]] <- first }
    } else {
      for (i in seq_along(parts)) {
        out[[length(out) + 1]] <- list(type = "group", name = paste0("split", idx[i], "_", length(out)), title = titles[[idx[i]]], items = list(parts[[i]]))
      }
    }
  }
  out
}

# 依「分割檔案」設定執行 fun(df)。fun 回傳 list(title, items, saved, n)；
# 分割時每一組各執行一次，結果包成以組別為標題的群組；某一組失敗不影響其他組。
# saved: list(list(name, label, values))，values 與 df 的列對齊，這裡轉回與原始資料列對齊。
pu_each <- function(roles, fun) {
  rows <- pu_rows(roles)
  total <- pu_nrow()
  saved <- list()
  put_saved <- function(sv, rws) {
    for (s in sv) {
      if (is.null(saved[[s$name]])) saved[[s$name]] <<- list(name = s$name, label = s$label, values = rep(NA_real_, total))
      saved[[s$name]]$values[rws] <<- s$values
    }
  }
  fin_saved <- function() unname(lapply(saved, function(s) { s$values <- I(s$values); s }))
  groups <- pu_split_groups(rows)
  if (is.null(groups)) {
    r <- fun(pu_frame(roles, rows))
    put_saved(r$saved, rows)
    return(list(n = if (is.null(r$n)) length(rows) else r$n, title = r$title, items = r$items, saved = fin_saved()))
  }
  items <- list(); title <- NULL; n <- 0L
  compare <- identical(.pu$split_mode, "compare")
  per <- list()
  for (k in seq_along(groups)) {
    g <- groups[[k]]
    r <- tryCatch(fun(pu_frame(roles, g$rows)), error = function(e) list(error = conditionMessage(e)))
    if (!is.null(r$error)) {
      sub <- list(list(type = "text", name = "pu_error", title = "", content = r$error))
      if (compare) {
        items[[length(items) + 1]] <- list(type = "group", name = paste0("split", k), title = g$title, items = sub)
        per[[k]] <- list()
        next
      }
    } else {
      sub <- r$items
      if (is.null(title)) title <- r$title
      put_saved(r$saved, g$rows)
      n <- n + (if (is.null(r$n)) length(g$rows) else r$n)
    }
    if (compare) per[[k]] <- sub
    else if (length(sub)) items[[length(items) + 1]] <- list(type = "group", name = paste0("split", k), title = g$title, items = sub)
  }
  if (compare) {
    merged <- pu_compare_items(per, lapply(groups, function(g) g$labs), lapply(groups, function(g) g$title))
    items <- c(merged, items)
  }
  list(n = n, title = title, items = items, saved = fin_saved())
}

# ---- 參數轉換 --------------------------------------------------------------

# JSON 陣列若全為純量就壓成向量，否則保留為 list（例如迴歸的 blocks）。
pu_simplify <- function(x) {
  if (!is.list(x)) return(x)
  if (length(x) == 0) return(x)
  if (is.null(names(x)) && all(vapply(x, function(e) is.atomic(e) && length(e) == 1, logical(1)))) {
    return(unlist(x))
  }
  lapply(x, pu_simplify)
}

# ---- 結果序列化 ------------------------------------------------------------

pu_cell <- function(cell) {
  v <- cell$value
  if (is.null(v) || length(v) == 0) v <- NA
  if (is.list(v)) v <- v[[1]]
  if (is.factor(v)) v <- as.character(v)
  if (is.numeric(v) && length(v) == 1 && !is.na(v) && !is.finite(v)) {
    v <- if (is.nan(v)) "NaN" else if (v > 0) "Inf" else "-Inf"
  } else if (is.numeric(v) && length(v) == 1 && is.nan(v)) {
    v <- "NaN"
  }
  out <- list(v = v[1])
  fn <- cell$footnotes
  if (length(fn)) out$fn <- as.list(as.character(fn))
  sy <- cell$symbols
  if (length(sy)) out$sy <- paste(as.character(sy), collapse = "")
  fmt <- cell$format
  if (!is.null(fmt) && length(fmt) == 1 && fmt != 0) out$f <- fmt
  out
}

pu_ser_table <- function(t) {
  n <- t$rowCount
  if (n == 0) return(NULL)
  cols <- Filter(function(c) isTRUE(c$visible), t$columns)
  if (!length(cols)) return(NULL)
  columns <- lapply(unname(cols), function(c) {
    st <- c$superTitle
    list(
      name = c$name, title = c$title,
      superTitle = if (is.null(st) || !nzchar(st)) NULL else st,
      type = c$type, format = c$format,
      combineBelow = isTRUE(c$combineBelow)
    )
  })
  rows <- lapply(seq_len(n), function(i) lapply(unname(cols), function(c) pu_cell(c$cells[[i]])))
  notes <- unname(lapply(t$notes, function(nt) nt$note))
  notes <- Filter(function(s) !is.null(s) && nzchar(s), notes)
  list(type = "table", name = t$name, title = t$title, columns = columns, rows = rows, notes = notes)
}

pu_ser_image <- function(im) {
  w <- im$width; h <- im$height
  if (is.null(w) || w <= 0) w <- 400
  if (is.null(h) || h <= 0) h <- 300
  s <- svglite::svgstring(width = w / 72, height = h / 72, standalone = TRUE)
  ok <- tryCatch({
    r <- im$print()
    !identical(r, FALSE)
  }, error = function(e) FALSE)
  grDevices::dev.off()
  if (!ok) return(NULL)
  svg <- as.character(s())
  if (!grepl("<(path|circle|polyline|polygon|line|text)[ >]", svg)) return(NULL)
  list(type = "image", name = im$name, title = im$title, svg = svg, width = w, height = h)
}

pu_ser <- function(el) {
  vis <- tryCatch(isTRUE(el$visible), error = function(e) FALSE)
  if (!vis) return(NULL)
  if (inherits(el, "Table")) return(pu_ser_table(el))
  if (inherits(el, "Image")) return(pu_ser_image(el))
  if (inherits(el, "Group") || inherits(el, "Array")) {
    # Group 的子元素可能剛好叫 "items"（例如信度分析的項目統計表），不能直接用 el$items
    children <- if (inherits(el, "Array")) unname(el$items) else lapply(el$itemNames, function(nm) el$get(nm))
    items <- Filter(Negate(is.null), lapply(children, pu_ser))
    if (!length(items)) return(NULL)
    return(list(type = "group", name = el$name, title = el$title, items = items))
  }
  if (inherits(el, "Preformatted")) {
    ct <- el$content
    if (is.null(ct) || !nzchar(ct)) return(NULL)
    return(list(type = "text", name = el$name, title = el$title, content = ct))
  }
  if (inherits(el, "Html")) {
    ct <- el$content
    if (is.null(ct) || !nzchar(ct)) return(NULL)
    return(list(type = "html", name = el$name, title = el$title, content = ct))
  }
  NULL
}

# ---- 執行分析 --------------------------------------------------------------

# req: { fn, args, roles, pkg }；pkg 為 "pu" 時呼叫本檔的 pu_an_<fn>（jmv 沒有的分析），否則呼叫 jmv。
pu_run <- function(req_json) {
  req <- jsonlite::fromJSON(req_json, simplifyVector = FALSE)
  trace <- character(0)
  old_scope <- pu_scope_push(req$scope)
  on.exit(pu_scope_pop(old_scope), add = TRUE)
  out <- tryCatch({
    args <- lapply(req$args, pu_simplify)
    # JSON 的 null 表示「明確傳入 NULL」（例如 cfa 的 resCov 沒有預設值）；空陣列則略過該參數
    nulls <- names(req$args)[vapply(req$args, is.null, logical(1))]
    args <- Filter(function(a) length(a) > 0, args)
    for (nm in nulls) args[nm] <- list(NULL)
    custom <- identical(req$pkg, "pu")
    fn <- if (custom) get(paste0("pu_an_", req$fn), mode = "function") else getExportedValue("jmv", req$fn)
    warns <- character(0)
    one <- function(df) {
      res <- withCallingHandlers(
        do.call(fn, c(list(data = df), args)),
        warning = function(w) {
          warns <<- c(warns, conditionMessage(w))
          invokeRestart("muffleWarning")
        },
        error = function(e) {
          cs <- sys.calls()
          trace <<- utils::tail(vapply(cs, function(x) substr(paste(deparse(x), collapse = " "), 1, 120), ""), 25)
        }
      )
      # extra：附加在同一個分析後面的自訂表格（例如 jmv 沒有的事後比較方法）
      more <- list()
      for (ex in req$extra) {
        xr <- do.call(get(paste0("pu_an_", ex$fn), mode = "function"), c(list(data = df), lapply(ex$args, pu_simplify)))
        more <- c(more, xr$items)
      }
      if (custom) { res$items <- c(res$items, more); return(res) }
      # 分析附屬的圖表改用灰階配色（規格：單一配色，印成黑白仍可辨識）
      tryCatch({
        priv <- res$options$.__enclos_env__$private
        priv$.theme <- "minimal"
        priv$.palette <- "Greys"
      }, error = function(e) NULL)
      ser <- pu_ser(res)
      list(title = res$title, items = c(if (is.null(ser)) list() else ser$items, more))
    }
    r <- pu_each(req$roles, one)
    list(ok = TRUE, n = r$n, title = r$title, items = r$items, saved = r$saved,
         warnings = as.list(unique(c(.pu$row_note, warns))))
  }, error = function(e) {
    list(ok = FALSE, error = conditionMessage(e), trace = as.list(trace))
  })
  while (grDevices::dev.cur() > 1) grDevices::dev.off()
  pu_json(out)
}

# ---- 獨立圖表 --------------------------------------------------------------

pu_theme <- function(base_size = 13, base_family = "") {
  ggplot2::theme_classic(base_size = base_size, base_family = base_family) +
    ggplot2::theme(
      plot.title = ggplot2::element_text(hjust = 0.5, face = "bold", size = base_size + 1),
      axis.text = ggplot2::element_text(colour = "black"),
      legend.position = "bottom",
      legend.title = ggplot2::element_text(margin = ggplot2::margin(r = 10))
    )
}

pu_label <- function(name) {
  v <- .pu$meta[[name]]
  if (!is.null(v) && !is.null(v$label) && nzchar(v$label)) v$label else name
}

# spec: { kind, x, y, group, title, xlab, ylab, density, regline, percent, error, width, height }
pu_chart <- function(spec_json) {
  sp <- jsonlite::fromJSON(spec_json, simplifyVector = FALSE)
  old_scope <- pu_scope_push(sp$scope)
  on.exit(pu_scope_pop(old_scope), add = TRUE)
  gg <- asNamespace("ggplot2")
  after_stat <- gg$after_stat
  FILL <- "grey72"; LINE <- "grey15"
  # 圖表編輯器的外觀設定
  st <- sp$style
  if (is.null(st)) st <- list()
  snum <- function(k) { v <- st[[k]]; if (is.null(v) || !is.numeric(v) || length(v) != 1 || !is.finite(v)) NA_real_ else as.numeric(v) }
  colour_mode <- identical(st$palette, "color")
  PAL <- c("#4477AA", "#EE6677", "#228833", "#CCBB44", "#66CCEE", "#AA3377", "#BBBBBB", "#222255")
  if (!is.null(st$color) && grepl("^#[0-9A-Fa-f]{6}$", st$color)) FILL <- st$color else if (colour_mode) FILL <- PAL[1]
  fill_scale <- function(name, start = 0.3) if (colour_mode) gg$scale_fill_manual(values = rep(PAL, 4), name = name) else gg$scale_fill_grey(start = start, end = 0.9, name = name)
  fmt_lab <- function(v, stat) if (stat == "count") format(round(v)) else if (stat == "percent") sprintf("%.1f%%", v) else formatC(v, digits = 2, format = "f")
  flip <- isTRUE(st$flip) && sp$kind %in% c("bar", "barx", "box")
  out <- tryCatch({
    roles <- list()
    kind <- sp$kind
    has <- function(k) !is.null(sp[[k]]) && nzchar(sp[[k]])
    if (kind == "hist") { roles[[sp$x]] <- "numeric" }
    else if (kind == "bar") { roles[[sp$x]] <- "factor" }
    else if (kind == "box") { roles[[sp$y]] <- "numeric"; if (has("group")) roles[[sp$group]] <- "factor" }
    else if (kind == "scatter") { roles[[sp$x]] <- "numeric"; roles[[sp$y]] <- "numeric" }
    else if (kind == "means") { roles[[sp$y]] <- "numeric"; roles[[sp$group]] <- "factor" }
    else if (kind == "qq") { roles[[sp$x]] <- "numeric" }
    else if (kind %in% c("barx", "line", "area")) { roles[[sp$x]] <- "factor"; if (has("y")) roles[[sp$y]] <- "numeric" }
    else if (kind == "pie") { roles[[sp$x]] <- "factor" }
    else if (kind == "scatmat") { for (v in unlist(sp$vars)) roles[[v]] <- "numeric" }
    else stop("PU_BADCHART")
    if (kind %in% c("hist", "scatter", "barx", "line", "area") && has("group")) roles[[sp$group]] <- "factor"
    if (has("panel") && kind != "scatmat") roles[[sp$panel]] <- "factor"
    stat <- if (is.null(sp$stat) || !nzchar(sp$stat)) "count" else sp$stat
    if (kind %in% c("barx", "line", "area") && !(stat %in% c("count", "percent")) && !has("y")) stop("PU_CHARTNEEDY")
    STAT_LABEL <- c(count = "次數", percent = "百分比 (%)", mean = "平均數", median = "中位數", sum = "總和")
    SHAPES <- c(1, 16, 2, 17, 0, 15, 5, 4)
    draw <- function(df) {
    names_in <- names(df)
    d <- stats::setNames(df, paste0("v", seq_along(df)))
    col <- function(nm) paste0("v", match(nm, names_in))
    xlab <- NULL; ylab <- NULL
    if (has("panel")) d <- d[!is.na(d[[col(sp$panel)]]), , drop = FALSE]
    if (kind == "hist" && has("group")) d <- d[!is.na(d[[col(sp$group)]]), , drop = FALSE]
    if (kind == "scatmat") {
      vs <- unlist(sp$vars)
      d <- d[stats::complete.cases(d), , drop = FALSE]
      if (nrow(d) < 2) stop("PU_FEWDATA")
      w <- if (is.null(sp$width)) min(760, 130 * length(vs) + 60) else sp$width
      img <- pu_plot("chart", "", w, w, function() {
        graphics::pairs(d, labels = vapply(vs, pu_label, ""), pch = 1, col = "grey20", gap = 0.4, cex = 0.7, cex.labels = 1.1,
                        main = if (has("title")) sp$title else NULL)
      })
      if (is.null(img)) stop("PU_FEWDATA")
      return(list(n = nrow(d), items = list(img)))
    }
    if (kind %in% c("barx", "line", "area", "pie")) {
      xc <- col(sp$x)
      keep <- !is.na(d[[xc]])
      if (has("group")) keep <- keep & !is.na(d[[col(sp$group)]])
      if (has("y") && !(stat %in% c("count", "percent"))) keep <- keep & !is.na(d[[col(sp$y)]])
      d <- d[keep, , drop = FALSE]
      if (nrow(d) < 1) stop("PU_FEWDATA")
      by <- list(x = droplevels(d[[xc]]))
      if (has("group") && kind != "pie") by$g <- droplevels(d[[col(sp$group)]])
      if (has("panel")) by$panel <- droplevels(d[[col(sp$panel)]])
      if (stat %in% c("count", "percent") || kind == "pie") {
        s <- as.data.frame(table(by), responseName = "val", stringsAsFactors = FALSE)
        if (stat == "percent" || kind == "pie") {
          tot <- if (length(by) > 1) stats::ave(s$val, interaction(s[setdiff(names(by), "x")], drop = TRUE), FUN = sum) else sum(s$val)
          s$pct <- ifelse(tot > 0, s$val / tot * 100, 0)
          if (stat == "percent" && kind != "pie") s$val <- s$pct
        }
        s$lo <- NA_real_; s$hi <- NA_real_
      } else {
        yv <- d[[col(sp$y)]]
        f <- switch(stat, mean = mean, median = stats::median, sum = sum, stop("PU_BADCHART"))
        s <- stats::aggregate(list(val = yv), by, f)
        s$lo <- NA_real_; s$hi <- NA_real_
        if (stat == "mean" && !is.null(sp$error) && sp$error %in% c("ci", "se")) {
          nn <- stats::aggregate(list(n = yv), by, length)$n
          se <- stats::aggregate(list(s = yv), by, stats::sd)$s / sqrt(nn)
          half <- if (sp$error == "se") se else stats::qt(0.975, pmax(nn - 1, 1)) * se
          half[!is.finite(half)] <- NA_real_
          s$lo <- s$val - half; s$hi <- s$val + half
        }
      }
      for (nm in names(by)) s[[nm]] <- factor(s[[nm]], levels = levels(by[[nm]]))
      has_g <- !is.null(by$g)
      ng <- if (has_g) nlevels(by$g) else 1
      ylab <- if (stat %in% c("count", "percent")) STAT_LABEL[[stat]] else sprintf("%s（%s）", pu_label(sp$y), STAT_LABEL[[stat]])
      xlab <- pu_label(sp$x)
      if (kind == "pie") {
        s <- s[s$val > 0, , drop = FALSE]
        s$lab <- sprintf("%s（%.1f%%）", as.character(s$x), s$pct)
        s$lab <- factor(s$lab, levels = unique(s$lab[order(as.integer(s$x))]))
        p <- gg$ggplot(s, gg$aes(x = "", y = val, fill = lab)) + gg$geom_col(colour = "white", linewidth = 0.6, width = 1) +
          gg$coord_polar(theta = "y", direction = -1) + fill_scale(pu_label(sp$x), 0.25)
        xlab <- NULL; ylab <- NULL
      } else if (kind == "barx") {
        pos <- if (is.null(sp$position) || !has_g) "dodge" else sp$position
        if (has_g) {
          p <- gg$ggplot(s, gg$aes(x = x, y = val, fill = g)) +
            gg$geom_col(position = if (pos == "dodge") gg$position_dodge(width = 0.8) else pos, colour = LINE, linewidth = 0.3, width = if (pos == "dodge") 0.75 else 0.7) +
            fill_scale(pu_label(sp$group))
          if (pos == "fill") ylab <- "比例"
        } else {
          p <- gg$ggplot(s, gg$aes(x = x, y = val)) + gg$geom_col(fill = FILL, colour = LINE, linewidth = 0.3, width = 0.7)
        }
        if (pos == "dodge" && any(!is.na(s$lo))) {
          p <- p + gg$geom_errorbar(gg$aes(ymin = lo, ymax = hi, group = if (has_g) g else 1), position = gg$position_dodge(width = 0.8), width = 0.18, colour = "black")
        }
        if (isTRUE(st$labels)) {
          s$lab <- fmt_lab(if (pos == "fill" && has_g) stats::ave(s$val, s$x, FUN = function(v) if (sum(v) > 0) v / sum(v) * 100 else 0) else s$val, if (pos == "fill" && has_g) "percent" else stat)
          tsz <- 3.4
          p <- p + (if (!has_g) gg$geom_text(data = s, gg$aes(x = x, y = val, label = lab), vjust = if (flip) 0.5 else -0.5, hjust = if (flip) -0.2 else 0.5, size = tsz)
                    else if (pos == "dodge") gg$geom_text(data = s, gg$aes(x = x, y = val, label = lab, group = g), position = gg$position_dodge(width = 0.8), vjust = if (flip) 0.5 else -0.5, hjust = if (flip) -0.2 else 0.5, size = tsz)
                    else gg$geom_text(data = s, gg$aes(x = x, y = val, label = lab, group = g), position = if (pos == "fill") gg$position_fill(vjust = 0.5) else gg$position_stack(vjust = 0.5), size = tsz))
        }
      } else {
        if (kind == "area") {
          p <- if (has_g) gg$ggplot(s, gg$aes(x = x, y = val, group = g, fill = g)) + gg$geom_area(position = "stack", colour = LINE, linewidth = 0.3) + fill_scale(pu_label(sp$group))
               else gg$ggplot(s, gg$aes(x = x, y = val, group = 1)) + gg$geom_area(fill = FILL, colour = LINE, linewidth = 0.4)
        } else if (has_g) {
          p <- gg$ggplot(s, gg$aes(x = x, y = val, group = g, linetype = g, shape = g))
          p <- p + (if (colour_mode) gg$geom_line(gg$aes(colour = g), linewidth = 0.7) else gg$geom_line(colour = LINE, linewidth = 0.6)) +
            (if (colour_mode) gg$geom_point(gg$aes(colour = g), size = 2.6, fill = "white") else gg$geom_point(size = 2.6, colour = "black", fill = "white")) +
            gg$scale_shape_manual(values = rep(SHAPES, length.out = ng)) +
            gg$labs(linetype = pu_label(sp$group), shape = pu_label(sp$group), colour = pu_label(sp$group)) + gg$theme(legend.key.width = grid::unit(30, "pt"))
          if (colour_mode) p <- p + gg$scale_colour_manual(values = rep(PAL, 4))
          if (any(!is.na(s$lo))) p <- p + gg$geom_errorbar(gg$aes(ymin = lo, ymax = hi), width = 0.1, linetype = "solid", colour = LINE)
        } else {
          p <- gg$ggplot(s, gg$aes(x = x, y = val, group = 1)) + gg$geom_line(colour = LINE, linewidth = 0.6)
          if (any(!is.na(s$lo))) p <- p + gg$geom_errorbar(gg$aes(ymin = lo, ymax = hi), width = 0.1, colour = LINE)
          p <- p + gg$geom_point(size = 2.8, shape = 21, fill = "white", colour = "black")
        }
      }
      if (!is.null(by$panel)) p <- p + gg$facet_wrap(gg$vars(panel))
    } else if (kind == "hist") {
      x <- d[[col(sp$x)]]; d <- d[!is.na(x), , drop = FALSE]; x <- d[[col(sp$x)]]
      if (length(x) < 2) stop("PU_FEWDATA")
      bins <- max(5, grDevices::nclass.FD(x), grDevices::nclass.Sturges(x)); bins <- min(bins, 50)
      p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]]))
      if (isTRUE(sp$density)) {
        p <- p + gg$geom_histogram(gg$aes(y = after_stat(density)), bins = bins, fill = FILL, colour = LINE, linewidth = 0.3) +
          gg$geom_density(colour = "black", linewidth = 0.8)
        ylab <- "密度"
      } else {
        p <- p + gg$geom_histogram(bins = bins, fill = FILL, colour = LINE, linewidth = 0.3)
        ylab <- "次數"
      }
      if (isTRUE(sp$normal) && isTRUE(sp$density)) {
        p <- p + gg$stat_function(fun = stats::dnorm, args = list(mean = mean(x), sd = stats::sd(x)), colour = "black", linetype = "dashed", linewidth = 0.7)
      }
      if (has("group")) p <- p + gg$facet_wrap(stats::as.formula(paste("~", col(sp$group))), ncol = 1)
      xlab <- pu_label(sp$x)
    } else if (kind == "bar") {
      x <- d[[col(sp$x)]]; d <- d[!is.na(x), , drop = FALSE]
      if (nrow(d) < 1) stop("PU_FEWDATA")
      if (isTRUE(sp$percent)) {
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]])) +
          gg$geom_bar(gg$aes(y = after_stat(count / sum(count) * 100)), fill = FILL, colour = LINE, linewidth = 0.3, width = 0.7)
        if (isTRUE(st$labels)) p <- p + gg$geom_text(stat = "count", gg$aes(y = after_stat(count / sum(count) * 100), label = after_stat(sprintf("%.1f%%", count / sum(count) * 100))), vjust = if (flip) 0.5 else -0.5, hjust = if (flip) -0.2 else 0.5, size = 3.4)
        ylab <- "百分比 (%)"
      } else {
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]])) +
          gg$geom_bar(fill = FILL, colour = LINE, linewidth = 0.3, width = 0.7)
        if (isTRUE(st$labels)) p <- p + gg$geom_text(stat = "count", gg$aes(label = after_stat(count)), vjust = if (flip) 0.5 else -0.5, hjust = if (flip) -0.2 else 0.5, size = 3.4)
        ylab <- "次數"
      }
      xlab <- pu_label(sp$x)
    } else if (kind == "box") {
      d <- d[!is.na(d[[col(sp$y)]]), , drop = FALSE]
      if (has("group")) {
        d <- d[!is.na(d[[col(sp$group)]]), , drop = FALSE]
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$group)]], y = .data[[col(sp$y)]]))
        xlab <- pu_label(sp$group)
      } else {
        p <- gg$ggplot(d, gg$aes(x = "", y = .data[[col(sp$y)]]))
        xlab <- ""
      }
      if (nrow(d) < 1) stop("PU_FEWDATA")
      p <- p + gg$geom_boxplot(fill = FILL, colour = LINE, width = 0.5, outlier.shape = 1, outlier.size = 2)
      ylab <- pu_label(sp$y)
    } else if (kind == "scatter") {
      d <- d[stats::complete.cases(d), , drop = FALSE]
      if (nrow(d) < 2) stop("PU_FEWDATA")
      if (has("group")) {
        ngs <- nlevels(droplevels(d[[col(sp$group)]]))
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]], y = .data[[col(sp$y)]], shape = .data[[col(sp$group)]], linetype = .data[[col(sp$group)]]))
        if (colour_mode) p <- p + gg$aes(colour = .data[[col(sp$group)]]) + gg$geom_point(size = 2) + gg$scale_colour_manual(values = rep(PAL, 4))
        else p <- p + gg$geom_point(size = 2, colour = LINE)
        p <- p + gg$scale_shape_manual(values = rep(SHAPES, length.out = ngs)) +
          gg$labs(shape = pu_label(sp$group), linetype = pu_label(sp$group), colour = pu_label(sp$group)) + gg$theme(legend.key.width = grid::unit(30, "pt"))
      } else {
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]], y = .data[[col(sp$y)]])) + gg$geom_point(shape = 1, size = 2, colour = LINE)
      }
      if (isTRUE(sp$regline)) p <- p + (if (colour_mode && has("group")) gg$geom_smooth(method = "lm", formula = y ~ x, se = FALSE, linewidth = 0.8) else gg$geom_smooth(method = "lm", formula = y ~ x, se = FALSE, colour = "black", linewidth = 0.8))
      xlab <- pu_label(sp$x); ylab <- pu_label(sp$y)
    } else if (kind == "means") {
      d <- d[stats::complete.cases(d), , drop = FALSE]
      if (nrow(d) < 2) stop("PU_FEWDATA")
      g <- d[[col(sp$group)]]; y <- d[[col(sp$y)]]
      lv <- levels(droplevels(g))
      s <- do.call(rbind, lapply(lv, function(l) {
        yy <- y[g == l]; n <- length(yy); m <- mean(yy); se <- stats::sd(yy) / sqrt(n)
        half <- if (identical(sp$error, "se")) se else if (identical(sp$error, "none")) 0 else stats::qt(0.975, n - 1) * se
        data.frame(g = l, m = m, lo = m - half, hi = m + half)
      }))
      s$g <- factor(s$g, levels = lv)
      p <- gg$ggplot(s, gg$aes(x = g, y = m, group = 1)) + gg$geom_line(colour = LINE, linewidth = 0.6)
      if (!identical(sp$error, "none")) p <- p + gg$geom_errorbar(gg$aes(ymin = lo, ymax = hi), width = 0.12, colour = LINE)
      p <- p + gg$geom_point(size = 3, shape = 21, fill = "white", colour = "black")
      xlab <- pu_label(sp$group)
      ylab <- paste0(pu_label(sp$y), if (identical(sp$error, "se")) "（平均數 ± 標準誤）" else if (identical(sp$error, "none")) "（平均數）" else "（平均數與 95% 信賴區間）")
    } else if (kind == "qq") {
      x <- d[[col(sp$x)]]; d <- d[!is.na(x), , drop = FALSE]
      if (nrow(d) < 3) stop("PU_FEWDATA")
      p <- gg$ggplot(d, gg$aes(sample = .data[[col(sp$x)]])) + gg$stat_qq(shape = 1, size = 2, colour = LINE) + gg$stat_qq_line(colour = "black")
      xlab <- "理論分位數"; ylab <- pu_label(sp$x)
    }
    if (has("xlab")) xlab <- sp$xlab
    if (has("ylab")) ylab <- sp$ylab
    if (has("panel") && !(kind %in% c("barx", "line", "area", "pie"))) p <- p + gg$facet_wrap(stats::as.formula(paste("~", col(sp$panel))))
    th <- p$theme
    bs <- snum("fontSize")
    p <- p + gg$labs(x = xlab, y = ylab, title = if (has("title")) sp$title else NULL) +
      pu_theme(if (is.na(bs)) 13 else min(28, max(7, bs)), if (identical(st$font, "serif")) "serif" else "") + th
    if (kind == "pie") p <- p + gg$theme(axis.line = gg$element_blank(), axis.text = gg$element_blank(), axis.ticks = gg$element_blank(), legend.position = "right")
    if (!is.null(st$legend) && st$legend %in% c("bottom", "right", "top", "none")) p <- p + gg$theme(legend.position = st$legend)
    if (kind != "pie") {
      if (isTRUE(st$grid)) p <- p + gg$theme(panel.grid.major = gg$element_line(colour = "grey85", linewidth = 0.3))
      # 座標軸範圍與刻度間距：只對連續軸有效（長條圖的類別軸、盒鬚圖的分組軸不適用）
      brk <- function(step) function(lims) { b <- seq(floor(lims[1] / step) * step, lims[2] + step * 1e-9, by = step); if (length(b) > 200) scales::extended_breaks()(lims) else b }
      x_cont <- kind %in% c("hist", "scatter", "qq")
      ystep <- snum("ystep"); xstep <- snum("xstep")
      if (!is.na(ystep) && ystep > 0) p <- p + gg$scale_y_continuous(breaks = brk(ystep))
      if (x_cont && !is.na(xstep) && xstep > 0) p <- p + gg$scale_x_continuous(breaks = brk(xstep))
      lim <- function(lo, hi, axis) {
        if (is.na(lo) && is.na(hi)) return(NULL)
        if (is.na(lo) || is.na(hi)) {
          r <- tryCatch({ pp <- gg$ggplot_build(p)$layout$panel_params[[1]]; if (axis == "y") pp$y.range else pp$x.range }, error = function(e) NULL)
          if (is.null(r)) return(NULL)
          if (is.na(lo)) lo <- r[1]
          if (is.na(hi)) hi <- r[2]
        }
        if (!(hi > lo)) stop("PU_AXISRANGE")
        c(lo, hi)
      }
      yl <- lim(snum("ymin"), snum("ymax"), "y")
      xl <- if (x_cont) lim(snum("xmin"), snum("xmax"), "x") else NULL
      if (flip) p <- p + gg$coord_flip(ylim = yl)
      else if (!is.null(yl) || !is.null(xl)) p <- p + gg$coord_cartesian(xlim = xl, ylim = yl)
    }
    w <- if (is.null(sp$width)) 480 else sp$width
    h <- if (is.null(sp$height)) 360 else sp$height
    s <- svglite::svgstring(width = w / 72, height = h / 72, standalone = TRUE)
    print(p)
    grDevices::dev.off()
    list(n = nrow(d), items = list(list(type = "image", name = "chart", title = "", svg = as.character(s()), width = w, height = h)))
    }
    r <- pu_each(roles, draw)
    list(ok = TRUE, n = r$n, items = r$items, warnings = as.list(.pu$row_note))
  }, error = function(e) list(ok = FALSE, error = conditionMessage(e)))
  while (grDevices::dev.cur() > 1) grDevices::dev.off()
  pu_json(out)
}

# ---- SPSS .sav 讀寫 --------------------------------------------------------

pu_read_sav <- function(path) {
  d <- haven::read_sav(path, user_na = TRUE)
  vars <- lapply(names(d), function(nm) {
    x <- d[[nm]]
    lab <- attr(x, "label", exact = TRUE)
    labs <- attr(x, "labels", exact = TRUE)
    na_values <- attr(x, "na_values", exact = TRUE)
    na_range <- attr(x, "na_range", exact = TRUE)
    is_date <- inherits(x, "Date") || inherits(x, "POSIXct")
    is_chr <- is.character(unclass(x))
    measure <- attr(x, "measure", exact = TRUE)
    vals <- if (is_date) as.character(x) else if (is_chr) as.character(unclass(x)) else as.numeric(unclass(x))
    miss <- as.list(na_values)
    if (!is.null(na_range) && !is_chr) {
      inr <- sort(unique(vals[!is.na(vals) & vals >= na_range[1] & vals <= na_range[2]]))
      miss <- c(miss, as.list(inr))
    }
    list(
      name = nm,
      type = if (is_date) "date" else if (is_chr) "text" else "numeric",
      label = if (is.null(lab)) "" else lab,
      measure = if (is.null(measure)) NULL else measure,
      valueLabels = if (is.null(labs)) list() else unname(Map(function(v, l) list(value = v, label = l), as.list(unclass(labs)), names(labs))),
      missing = unname(miss),
      values = vals
    )
  })
  pu_json(list(n = nrow(d), vars = vars))
}

# meta: { vars: [{id,name,type,measure,label,valueLabels,missing,decimals}] }
pu_write_sav <- function(meta_json, path) {
  meta <- jsonlite::fromJSON(meta_json, simplifyVector = FALSE)
  cols <- list()
  for (v in meta$vars) {
    x <- .pu$raw[[v$id]]
    is_num <- identical(v$type, "numeric")
    x <- if (is_num) as.numeric(x) else as.character(x)
    if (identical(v$type, "date") && !length(v$valueLabels) && !length(v$missing)) {
      # 日期存成 SPSS 的日期格式，SPSS 開啟後可直接做日期運算
      d <- suppressWarnings(as.Date(gsub("/", "-", x), format = "%Y-%m-%d"))
      if (!any(is.na(d) & !is.na(x))) {
        if (nzchar(v$label)) attr(d, "label") <- v$label
        attr(d, "measure") <- switch(v$measure, continuous = "scale", ordinal = "ordinal", "nominal")
        cols[[v$name]] <- d
        next
      }
    }
    labels <- NULL
    if (length(v$valueLabels)) {
      lv <- vapply(v$valueLabels, function(l) as.character(l$value), "")
      labels <- if (is_num) as.numeric(lv) else lv
      names(labels) <- vapply(v$valueLabels, function(l) l$label, "")
    }
    miss <- unlist(v$missing)
    na_values <- NULL
    if (length(miss)) na_values <- if (is_num) as.numeric(miss) else as.character(miss)
    if (length(na_values) > 3) na_values <- na_values[1:3]
    if (!is.null(labels) || !is.null(na_values)) {
      x <- haven::labelled_spss(x, labels = labels, na_values = na_values,
                                label = if (nzchar(v$label)) v$label else NULL)
    } else if (nzchar(v$label)) {
      attr(x, "label") <- v$label
    }
    attr(x, "measure") <- switch(v$measure, continuous = "scale", ordinal = "ordinal", "nominal")
    if (is_num) attr(x, "format.spss") <- sprintf("F8.%d", if (is.null(v$decimals)) 2L else as.integer(v$decimals))
    cols[[v$name]] <- x
  }
  df <- structure(cols, class = c("tbl_df", "tbl", "data.frame"), row.names = seq_len(length(cols[[1]])))
  haven::write_sav(df, path)
  invisible(NULL)
}

# ---- 集群分析（jmv 未提供；以 R 內建的 stats::kmeans 與 stats::hclust 計算） ----

pu_col <- function(name, title, type = "number", format = "", superTitle = NULL) {
  list(name = name, title = title, superTitle = superTitle, type = type, format = format, combineBelow = FALSE)
}

# rows: 每一列是一個 list，值的順序與 cols 相同
pu_tbl <- function(name, title, cols, rows, notes = character(0)) {
  list(type = "table", name = name, title = title, columns = cols,
       rows = lapply(rows, function(r) lapply(unname(r), function(v) list(v = v))),
       notes = as.list(notes))
}

# 取出分析用的數值矩陣：整列排除遺漏值，必要時標準化
pu_cluster_matrix <- function(data, vars, standardize) {
  x <- as.matrix(data[, vars, drop = FALSE])
  storage.mode(x) <- "double"
  ok <- stats::complete.cases(x)
  xs <- x[ok, , drop = FALSE]
  if (isTRUE(standardize) && nrow(xs) > 1) {
    s <- apply(xs, 2, stats::sd)
    if (any(!is.finite(s) | s == 0)) stop("variance is zero", call. = FALSE)
    xs <- scale(xs)
    attr(xs, "scaled:center") <- NULL
    attr(xs, "scaled:scale") <- NULL
  }
  list(x = xs, ok = ok)
}

pu_cluster_sizes <- function(cl, k, n_missing) {
  n <- length(cl)
  rows <- lapply(seq_len(k), function(j) list(as.character(j), sum(cl == j), sum(cl == j) / n))
  rows[[k + 1]] <- list("Valid", n, NA)
  rows[[k + 2]] <- list("Missing", n_missing, NA)
  pu_tbl("sizes", "Number of Cases in each Cluster",
         list(pu_col("cluster", "Cluster", "text"), pu_col("n", "N", "integer"), pu_col("pc", "% of Total", "number", "pc")), rows)
}

pu_cluster_centers <- function(name, title, centers, vars, notes = character(0)) {
  k <- nrow(centers)
  cols <- c(list(pu_col("var", "", "text")), lapply(seq_len(k), function(j) pu_col(paste0("c", j), as.character(j), superTitle = "Cluster")))
  rows <- lapply(seq_along(vars), function(i) c(list(vars[i]), as.list(unname(centers[, i]))))
  pu_tbl(name, title, cols, rows, notes)
}

# SPSS QUICK CLUSTER 的演算法（依 IBM SPSS Statistics Algorithms 文件）：
# 1. 依資料順序選出彼此分得夠開的 k 個觀察值當起始中心；
# 2. 反覆把觀察值指派給最近的中心、再以各群平均數更新中心，直到中心不再移動或達到迭代上限。
pu_kmeans_spss <- function(x, k, maxit = 10) {
  n <- nrow(x)
  cen <- x[seq_len(k), , drop = FALSE]
  d2c <- function(v) sqrt(colSums((t(cen) - v)^2))
  if (n > k) for (i in (k + 1):n) {
    xk <- x[i, ]
    d <- d2c(xk)
    dc <- as.matrix(stats::dist(cen)); diag(dc) <- Inf
    mn <- which(dc == min(dc), arr.ind = TRUE)[1, ]
    if (min(d) > min(dc)) {
      # 比最近的兩個中心之間還遠：取代這兩個中心裡離它較近的那一個
      r <- if (d[mn[1]] < d[mn[2]]) mn[1] else mn[2]
      cen[r, ] <- xk
    } else {
      o <- order(d); q <- o[1]; p2 <- o[2]
      if (d[p2] > min(dc[q, ])) cen[q, ] <- xk
    }
  }
  initial <- cen
  assign <- function(cen) {
    d <- vapply(seq_len(k), function(j) rowSums(sweep(x, 2, cen[j, ])^2), numeric(n))
    max.col(-matrix(d, nrow = n), ties.method = "first")
  }
  history <- list(); converged <- FALSE
  for (it in seq_len(maxit)) {
    cl <- assign(cen)
    new <- cen
    for (j in seq_len(k)) if (any(cl == j)) new[j, ] <- colMeans(x[cl == j, , drop = FALSE])
    change <- sqrt(rowSums((new - cen)^2))
    history[[it]] <- change
    cen <- new
    if (max(change) < 1e-12) { converged <- TRUE; break }
  }
  cl <- assign(cen)
  final <- cen
  for (j in seq_len(k)) if (any(cl == j)) final[j, ] <- colMeans(x[cl == j, , drop = FALSE])
  list(cluster = cl, centers = final, initial = initial, history = history, converged = converged)
}

pu_an_kmeans <- function(data, vars, k = 3, standardize = FALSE, init = "spss", maxit = 10, initial = FALSE, history = FALSE, anova = TRUE, dist = FALSE, plot = FALSE) {
  k <- as.integer(k)
  m <- pu_cluster_matrix(data, vars, standardize)
  xs <- m$x
  n <- nrow(xs)
  if (n <= k || nrow(unique(xs)) < k) stop("PU_CLUSTFEW", call. = FALSE)
  note <- if (isTRUE(standardize)) "Variables were standardized (z scores) before clustering" else character(0)
  items <- list()
  if (identical(init, "random")) {
    # 起始中心為隨機抽取；固定亂數種子並取 25 組起始值中最佳者，讓每次執行的結果相同
    old <- if (exists(".Random.seed", envir = globalenv())) get(".Random.seed", envir = globalenv()) else NULL
    on.exit(if (is.null(old)) suppressWarnings(rm(".Random.seed", envir = globalenv())) else assign(".Random.seed", old, envir = globalenv()))
    set.seed(20240101)
    km <- stats::kmeans(xs, centers = k, nstart = 25, iter.max = 100)
    # 集群編號依第一個變數的中心由小到大重新排列，方便解讀
    ord <- order(km$centers[, 1], seq_len(k))
    cl <- match(km$cluster, ord)
    centers <- km$centers[ord, , drop = FALSE]
  } else {
    km <- pu_kmeans_spss(xs, k, max(1L, as.integer(maxit)))
    cl <- km$cluster; centers <- km$centers
    if (length(unique(cl)) < k) stop("PU_CLUSTFEW", call. = FALSE)
    if (!km$converged) warning("PU_KM_MAXIT", call. = FALSE)
    if (isTRUE(initial)) items[[length(items) + 1]] <- pu_cluster_centers("initial", "Initial Cluster Centers", km$initial, vars)
    if (isTRUE(history)) {
      cols <- c(list(pu_col("it", "Iteration", "integer")), lapply(seq_len(k), function(j) pu_col(paste0("c", j), as.character(j), "number", "", superTitle = "Change in Cluster Centers")))
      items[[length(items) + 1]] <- pu_tbl("history", "Iteration History", cols,
        lapply(seq_along(km$history), function(i) c(list(i), as.list(km$history[[i]]))),
        if (km$converged) "Convergence achieved: no change in cluster centers" else sprintf("Iterations stopped because the maximum number of iterations (%d) was performed", as.integer(maxit)))
    }
  }
  items <- c(items, list(
    pu_cluster_centers("centers", "Final Cluster Centers", centers, vars, note),
    pu_cluster_sizes(cl, k, sum(!m$ok))
  ))
  if (isTRUE(dist)) {
    d <- as.matrix(stats::dist(centers))
    cols <- c(list(pu_col("cluster", "Cluster", "text")), lapply(seq_len(k), function(j) pu_col(paste0("c", j), as.character(j))))
    rows <- lapply(seq_len(k), function(i) c(list(as.character(i)), lapply(seq_len(k), function(j) if (i == j) NA else d[i, j])))
    items[[length(items) + 1]] <- pu_tbl("dist", "Distances between Final Cluster Centers", cols, rows)
  }
  if (isTRUE(anova)) {
    g <- factor(cl, levels = seq_len(k))
    rows <- lapply(seq_along(vars), function(i) {
      y <- xs[, i]
      gm <- tapply(y, g, mean); gn <- as.numeric(table(g))
      ssb <- sum(gn * (gm - mean(y))^2); ssw <- sum((y - gm[cl])^2)
      df1 <- k - 1; df2 <- n - k
      f <- (ssb / df1) / (ssw / df2)
      list(vars[i], ssb / df1, df1, ssw / df2, df2, f, stats::pf(f, df1, df2, lower.tail = FALSE))
    })
    items[[length(items) + 1]] <- pu_tbl("anova", "ANOVA", list(
      pu_col("var", "", "text"),
      pu_col("ms1", "Mean Square", superTitle = "Cluster"), pu_col("df1", "df", "integer", superTitle = "Cluster"),
      pu_col("ms2", "Mean Square", superTitle = "Error"), pu_col("df2", "df", "integer", superTitle = "Error"),
      pu_col("F", "F"), pu_col("p", "p", "number", "zto,pvalue")
    ), rows, "The F tests should be used only for descriptive purposes because the clusters have been chosen to maximize the differences among cases in different clusters")
  }
  if (isTRUE(plot)) {
    gg <- asNamespace("ggplot2")
    d <- data.frame(
      var = factor(rep(vars, each = k), levels = vars),
      cl = factor(rep(seq_len(k), times = length(vars))),
      y = as.vector(centers)
    )
    p <- gg$ggplot(d, gg$aes(x = var, y = y, group = cl, linetype = cl, shape = cl)) +
      gg$geom_line(colour = "grey15", linewidth = 0.6) + gg$geom_point(size = 3, colour = "black", fill = "white") +
      gg$scale_shape_manual(values = rep(c(21, 16, 24, 15, 23, 17, 25, 4), length.out = k)) +
      gg$labs(x = NULL, y = if (isTRUE(standardize)) "集群中心（Z 分數）" else "集群中心", linetype = "集群", shape = "集群") + pu_theme() +
      gg$theme(legend.title = gg$element_text(margin = gg$margin(r = 10)), legend.key.width = grid::unit(28, "pt"))
    w <- max(480, min(900, 90 * length(vars) + 120)); h <- 360
    s <- svglite::svgstring(width = w / 72, height = h / 72, standalone = TRUE)
    print(p)
    grDevices::dev.off()
    items[[length(items) + 1]] <- list(type = "image", name = "centersPlot", title = "Cluster Centers Plot", svg = as.character(s()), width = w, height = h)
  }
  member <- rep(NA_real_, nrow(data)); member[m$ok] <- cl
  list(title = "K-Means Cluster Analysis", items = items,
       saved = list(list(name = "集群", label = sprintf("K 平均數集群成員（%d 群）", k), values = member)))
}

# 組內連結（SPSS 的 WAVERAGE）：每一步合併「合併後群內所有成對距離的平均」最小的兩群。
# stats::hclust 沒有這個方法，這裡自行凝聚，回傳與 hclust 相同結構的物件。
pu_hclust_within <- function(dm) {
  D <- as.matrix(dm); n <- nrow(D)
  S <- D; diag(S) <- 0
  W <- numeric(n); N <- rep(1, n); id <- -seq_len(n); active <- rep(TRUE, n)
  merge <- matrix(0L, n - 1, 2); height <- numeric(n - 1)
  for (s in seq_len(n - 1)) {
    a <- which(active)
    NN <- outer(N[a], N[a], "+")
    val <- (outer(W[a], W[a], "+") + S[a, a, drop = FALSE]) / (NN * (NN - 1) / 2)
    val[lower.tri(val, diag = TRUE)] <- Inf
    ij <- arrayInd(which.min(val), dim(val))
    i <- a[ij[1]]; j <- a[ij[2]]
    pr <- c(id[i], id[j])
    merge[s, ] <- if (all(pr < 0)) sort(pr, decreasing = TRUE) else if (any(pr < 0)) c(min(pr), max(pr)) else sort(pr)
    height[s] <- val[ij[1], ij[2]]
    W[i] <- W[i] + W[j] + S[i, j]; N[i] <- N[i] + N[j]
    S[i, ] <- S[i, ] + S[j, ]; S[, i] <- S[i, ]; S[i, i] <- 0
    active[j] <- FALSE; id[i] <- s
  }
  ord <- integer(0); stack <- n - 1L
  while (length(stack)) {
    x <- stack[1]; stack <- stack[-1]
    if (x < 0) ord <- c(ord, -x) else stack <- c(merge[x, 1], merge[x, 2], stack)
  }
  structure(list(merge = merge, height = height, order = ord, labels = NULL, method = "within", dist.method = "custom"), class = "hclust")
}

pu_an_hclust <- function(data, vars, method = "average", measure = "seuclid", power = 3, k = 3, standardize = FALSE, schedule = TRUE, scheduleAll = FALSE, membership = FALSE, means = TRUE, dendPlot = TRUE) {
  k <- as.integer(k)
  rows_in <- .pu$cur_rows
  m <- pu_cluster_matrix(data, vars, standardize)
  xs <- m$x
  n <- nrow(xs)
  if (n <= k || n < 3) stop("PU_CLUSTFEW", call. = FALSE)
  if (n > 5000) stop("PU_CLUSTBIG", call. = FALSE)
  # 觀察值編號採資料檢視的列號
  case <- if (length(rows_in) == nrow(data)) rows_in[m$ok] else seq_len(n)
  hm <- switch(method, average = "average", single = "single", complete = "complete", centroid = "centroid", median = "median", ward = "ward.D", within = "within",
               stop("PU_BADMETHOD", call. = FALSE))
  if (method == "within" && n > 500) stop("PU_WITHINBIG", call. = FALSE)
  # 相似性量數（Pearson 相關、餘弦）：以 1 - 相似性 當作距離凝聚，係數欄再換回相似性
  sim <- measure %in% c("pearson", "cosine")
  if (sim && method %in% c("ward", "centroid", "median")) stop("PU_SIMMETHOD", call. = FALSE)
  if (sim && ncol(xs) < 2) stop("PU_SIMVARS", call. = FALSE)
  # 距離量數；預設為歐氏距離平方（SPSS 階層集群的預設）
  dm <- switch(measure, seuclid = stats::dist(xs)^2, euclid = stats::dist(xs), block = stats::dist(xs, method = "manhattan"),
               chebychev = stats::dist(xs, method = "maximum"),
               minkowski = stats::dist(xs, method = "minkowski", p = max(1, as.numeric(power))),
               pearson = {
                 r <- suppressWarnings(stats::cor(t(xs)))
                 if (anyNA(r)) stop("PU_SIMCONST", call. = FALSE)
                 stats::as.dist(1 - r)
               },
               cosine = {
                 nr <- sqrt(rowSums(xs^2))
                 if (any(nr == 0)) stop("PU_SIMCONST", call. = FALSE)
                 stats::as.dist(1 - tcrossprod(xs) / outer(nr, nr))
               },
               stop("PU_BADMETHOD", call. = FALSE))
  mlabel <- c(seuclid = "歐氏距離平方", euclid = "歐氏距離", block = "城市街區距離", chebychev = "Chebychev 距離", minkowski = "Minkowski 距離", pearson = "1 − Pearson 相關", cosine = "1 − 餘弦")[[measure]]
  hc <- if (method == "within") pu_hclust_within(dm) else stats::hclust(dm, method = hm)
  # Ward 法的係數為累積的組內誤差平方和（與 SPSS 相同）；其餘方法為合併時的距離（相似性量數則為相似性）
  coef <- if (method == "ward") cumsum(hc$height) / 2 else if (sim) 1 - hc$height else hc$height
  cl <- stats::cutree(hc, k = k)
  cl <- match(cl, unique(cl))
  items <- list()
  if (isTRUE(schedule)) {
    nm <- nrow(hc$merge)
    lab <- integer(nm); c1 <- integer(nm); c2 <- integer(nm); f1 <- integer(nm); f2 <- integer(nm); nxt <- integer(nm)
    for (s in seq_len(nm)) {
      a <- hc$merge[s, 1]; b <- hc$merge[s, 2]
      la <- if (a < 0) case[-a] else lab[a]; lb <- if (b < 0) case[-b] else lab[b]
      fa <- if (a < 0) 0L else a; fb <- if (b < 0) 0L else b
      if (a > 0) nxt[a] <- s
      if (b > 0) nxt[b] <- s
      if (la > lb) { t <- la; la <- lb; lb <- t; t <- fa; fa <- fb; fb <- t }
      c1[s] <- la; c2[s] <- lb; f1[s] <- fa; f2[s] <- fb; lab[s] <- la
    }
    brief <- nm > 60 && !(isTRUE(scheduleAll) && nm <= 1000)
    show <- if (brief) seq.int(nm - 29, nm) else seq_len(nm)
    rows <- lapply(show, function(s) list(s, c1[s], c2[s], coef[s], f1[s], f2[s], nxt[s]))
    items[[length(items) + 1]] <- pu_tbl("schedule", "Agglomeration Schedule", list(
      pu_col("stage", "Stage", "integer"),
      pu_col("c1", "Cluster 1", "integer", superTitle = "Cluster Combined"), pu_col("c2", "Cluster 2", "integer", superTitle = "Cluster Combined"),
      pu_col("coef", "Coefficients"),
      pu_col("f1", "Cluster 1", "integer", superTitle = "Stage Cluster First Appears"), pu_col("f2", "Cluster 2", "integer", superTitle = "Stage Cluster First Appears"),
      pu_col("next", "Next Stage", "integer")
    ), rows, c(
      if (sim) "Coefficients are similarities: larger values mean the clusters combined are more alike" else character(0),
      if (brief) sprintf("Only the last 30 of %d stages are shown", nm) else character(0),
      if (isTRUE(standardize)) "Variables were standardized (z scores) before clustering" else character(0)
    ))
  }
  if (isTRUE(membership)) {
    if (n > 1000) items[[length(items) + 1]] <- list(type = "text", name = "pu_note", title = "", content = "PU_MEMBERBIG")
    else items[[length(items) + 1]] <- pu_tbl("membership", "Cluster Membership", list(pu_col("case", "Case", "integer"), pu_col("cl", sprintf("%d Clusters", k), "integer")),
      lapply(seq_len(n), function(i) list(case[i], cl[i])))
  }
  items[[length(items) + 1]] <- pu_cluster_sizes(cl, k, sum(!m$ok))
  if (isTRUE(means)) {
    centers <- do.call(rbind, lapply(seq_len(k), function(j) colMeans(xs[cl == j, , drop = FALSE])))
    items[[length(items) + 1]] <- pu_cluster_centers("means", "Cluster Means", centers, vars)
  }
  if (isTRUE(dendPlot)) {
    w <- 560; h <- 400
    s <- svglite::svgstring(width = w / 72, height = h / 72, standalone = TRUE)
    graphics::par(mar = c(if (n <= 60) 3 else 1, 4.5, 1, 1), las = 1, mgp = c(3.3, 0.7, 0))
    # 觀察值不超過 60 個時在葉節點標出列號
    plot(hc, labels = if (n <= 60) case else FALSE, hang = -1, main = "", sub = "", xlab = "",
         ylab = if (method == "ward") "合併距離（Ward）" else sprintf("合併距離（%s）", mlabel), cex = if (n <= 30) 0.85 else 0.6, cex.axis = 0.85, cex.lab = 0.95)
    if (k >= 2) tryCatch(stats::rect.hclust(hc, k = k, border = "grey45"), error = function(e) NULL)
    grDevices::dev.off()
    items[[length(items) + 1]] <- list(type = "image", name = "dend", title = "Dendrogram", svg = as.character(s()), width = w, height = h)
  }
  member <- rep(NA_real_, nrow(data)); member[m$ok] <- cl
  list(title = "Hierarchical Cluster Analysis", items = items,
       saved = list(list(name = "集群", label = sprintf("階層集群成員（%d 群）", k), values = member)))
}

# ============================================================================
# 以下為 jmv 沒有的分析，以 R 內建函數與套件庫已有的套件（MASS、lme4／lmerTest、survival）計算，
# 回傳與 jmv 相同結構的表格與圖。
# ============================================================================

pu_plot <- function(name, title, w, h, draw) {
  s <- svglite::svgstring(width = w / 72, height = h / 72, standalone = TRUE)
  ok <- tryCatch({ draw(); TRUE }, error = function(e) FALSE)
  grDevices::dev.off()
  if (!ok) return(NULL)
  list(type = "image", name = name, title = title, svg = as.character(s()), width = w, height = h)
}

pu_ci_cols <- function(ciWidth) {
  st <- sprintf("%s%% Confidence Interval", format(ciWidth))
  list(pu_col("lower", "Lower", superTitle = st), pu_col("upper", "Upper", superTitle = st))
}

# ---- 事後比較：LSD、Bonferroni、Sidak、Scheffé（以單因子變異數分析的合併誤差項計算） ----

# SNK 與 Duncan：同質子集（與 SPSS 相同，以各組人數的調和平均數計算）
pu_range_subsets <- function(method, dep, lv, m, ng, mse, dfe, alpha) {
  k <- length(m); o <- order(m); ms <- m[o]
  nh <- k / sum(1 / ng); se <- sqrt(mse / nh)
  sig <- function(i, j) {
    p <- j - i + 1
    if (p < 2) return(1)
    pr <- stats::ptukey((ms[j] - ms[i]) / se, p, dfe)
    if (method == "duncan") 1 - pr^(1 / (p - 1)) else 1 - pr
  }
  # hom[i, j]：排序後第 i 到第 j 組的平均數沒有顯著差異（或被更大的同質範圍包含）
  hom <- matrix(FALSE, k, k)
  for (p in k:1) for (i in seq_len(k - p + 1)) {
    j <- i + p - 1
    hom[i, j] <- (p == 1) || sig(i, j) >= alpha || (i > 1 && hom[i - 1, j]) || (j < k && hom[i, j + 1])
  }
  sets <- list()
  for (i in seq_len(k)) for (j in i:k) if (hom[i, j] && !(i > 1 && hom[i - 1, j]) && !(j < k && hom[i, j + 1])) sets[[length(sets) + 1]] <- c(i, j)
  ns <- length(sets)
  rows <- lapply(seq_len(k), function(r) c(list(lv[o[r]], as.integer(ng[o[r]])), lapply(sets, function(s) if (r >= s[1] && r <= s[2]) ms[r] else NA_real_)))
  rows[[k + 1]] <- c(list("Sig.", NA_integer_), lapply(sets, function(s) sig(s[1], s[2])))
  notes <- c("Means for groups in homogeneous subsets are displayed", sprintf("Uses Harmonic Mean Sample Size = %.3f", nh))
  if (length(unique(ng)) > 1) notes <- c(notes, "The group sizes are unequal. The harmonic mean of the group sizes is used. Type I error levels are not guaranteed")
  pu_tbl(paste0("ph_", method, "_", dep), sprintf("%s Homogeneous Subsets – %s", if (method == "snk") "Student-Newman-Keuls" else "Duncan", dep),
    c(list(pu_col("g", "Group", "text"), pu_col("n", "N", "integer")),
      lapply(seq_len(ns), function(s) pu_col(paste0("s", s), as.character(s), superTitle = sprintf("Subset for alpha = %s", format(alpha))))),
    rows, notes)
}

# Dunnett：各組與控制組比較（雙尾）；p 值與臨界值取自多變量 t 分配
pu_dunnett <- function(dep, lv, m, ng, mse, dfe, alpha, ciWidth, ref) {
  k <- length(m)
  ctrl <- if (identical(ref, "first")) 1L else k
  oth <- setdiff(seq_len(k), ctrl)
  lam <- sqrt(ng[oth] / (ng[oth] + ng[ctrl]))
  R <- outer(lam, lam); diag(R) <- 1
  old <- if (exists(".Random.seed", envir = globalenv())) get(".Random.seed", envir = globalenv()) else NULL
  on.exit(if (is.null(old)) suppressWarnings(rm(".Random.seed", envir = globalenv())) else assign(".Random.seed", old, envir = globalenv()))
  set.seed(20240101)
  nc <- length(oth)
  alg <- mvtnorm::GenzBretz(maxpts = 100000, abseps = 1e-5)
  crit <- if (nc == 1) stats::qt(1 - alpha / 2, dfe) else as.numeric(mvtnorm::qmvt(1 - alpha, tail = "both.tails", df = dfe, corr = R, algorithm = alg)$quantile)
  rows <- lapply(seq_len(nc), function(j) {
    a <- oth[j]
    diff <- m[a] - m[ctrl]; se <- sqrt(mse * (1 / ng[a] + 1 / ng[ctrl])); t <- diff / se
    p <- if (nc == 1) 2 * stats::pt(-abs(t), dfe) else 1 - as.numeric(mvtnorm::pmvt(lower = rep(-abs(t), nc), upper = rep(abs(t), nc), df = dfe, corr = R, algorithm = alg))
    list(lv[a], lv[ctrl], diff, se, t, dfe, max(0, min(1, p)), diff - crit * se, diff + crit * se)
  })
  pu_tbl(paste0("ph_dunnett_", dep), sprintf("Dunnett Post-Hoc Test – %s", dep),
    c(list(pu_col("g1", "Group 1", "text"), pu_col("g2", "Group 2", "text"), pu_col("md", "Mean difference"), pu_col("se", "SE"),
           pu_col("t", "t"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")), pu_ci_cols(ciWidth)),
    rows, sprintf("Dunnett t-tests (2-sided) treat one group as a control (%s) and compare all other groups against it", lv[ctrl]))
}

pu_an_posthoc <- function(data, deps, group, methods, ciWidth = 95, dunnettRef = "last") {
  items <- list()
  labels <- c(lsd = "LSD", bonferroni = "Bonferroni", sidak = "Sidak", scheffe = "Scheffe")
  alpha <- 1 - ciWidth / 100
  for (dep in as.character(deps)) {
    ok <- !is.na(data[[dep]]) & !is.na(data[[group]])
    y <- data[[dep]][ok]; g <- droplevels(data[[group]][ok])
    lv <- levels(g); k <- length(lv); n <- length(y)
    if (k < 2 || n - k < 1) next
    m <- as.numeric(tapply(y, g, mean)); ng <- as.numeric(table(g))
    dfe <- n - k
    mse <- sum((y - m[as.integer(g)])^2) / dfe
    pairs <- utils::combn(k, 2)
    np <- ncol(pairs)
    for (method in as.character(methods)) {
      if (method %in% c("snk", "duncan")) { items[[length(items) + 1]] <- pu_range_subsets(method, dep, lv, m, ng, mse, dfe, alpha); next }
      if (method == "dunnett") { items[[length(items) + 1]] <- pu_dunnett(dep, lv, m, ng, mse, dfe, alpha, ciWidth, dunnettRef); next }
      rows <- lapply(seq_len(np), function(j) {
        a <- pairs[1, j]; b <- pairs[2, j]
        diff <- m[a] - m[b]; se <- sqrt(mse * (1 / ng[a] + 1 / ng[b])); t <- diff / se
        p0 <- 2 * stats::pt(-abs(t), dfe)
        if (method == "bonferroni") { p <- min(1, p0 * np); crit <- stats::qt(1 - alpha / (2 * np), dfe) }
        else if (method == "sidak") { p <- 1 - (1 - p0)^np; crit <- stats::qt(1 - (1 - (1 - alpha)^(1 / np)) / 2, dfe) }
        else if (method == "scheffe") { p <- stats::pf(t^2 / (k - 1), k - 1, dfe, lower.tail = FALSE); crit <- sqrt((k - 1) * stats::qf(1 - alpha, k - 1, dfe)) }
        else { p <- p0; crit <- stats::qt(1 - alpha / 2, dfe) }
        list(lv[a], lv[b], diff, se, t, dfe, p, diff - crit * se, diff + crit * se)
      })
      items[[length(items) + 1]] <- pu_tbl(
        paste0("ph_", method, "_", dep), sprintf("%s Post-Hoc Test – %s", labels[[method]], dep),
        c(list(pu_col("g1", "Group 1", "text"), pu_col("g2", "Group 2", "text"), pu_col("md", "Mean difference"), pu_col("se", "SE"),
               pu_col("t", "t"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")), pu_ci_cols(ciWidth)),
        rows,
        if (method == "lsd") "LSD does not adjust for multiple comparisons" else character(0))
    }
  }
  list(title = "Post Hoc Tests", items = items)
}

# ---- 逐步迴歸（SPSS REGRESSION 的 STEPWISE／FORWARD／BACKWARD：以 F 的機率決定進入與移除） ----

# forced：第一個區塊，以「輸入法」強迫進入，之後不會被移除；covs、factors：第二個區塊，逐步選取的候選變數。
# 類別變數以第一個類別為參照組編成虛擬變數，每個虛擬變數各自進出模型。
pu_an_stepreg <- function(data, dep, covs = character(0), factors = character(0), forced = character(0), method = "stepwise", pin = 0.05, pout = 0.10, excluded = TRUE, ci = FALSE, ciWidth = 95, collin = FALSE) {
  forced <- as.character(forced); factors <- as.character(factors)
  covs <- setdiff(as.character(covs), forced)
  d <- data[, c(dep, forced, covs, factors), drop = FALSE]
  d <- d[stats::complete.cases(d), , drop = FALSE]
  n <- nrow(d)
  if (n < 3) stop("too few observations", call. = FALSE)
  if (pin > pout) stop("PU_STEPPIN", call. = FALSE)
  xc <- list()
  for (v in c(forced, covs)) xc[[v]] <- as.numeric(d[[v]])
  for (f in factors) {
    fx <- droplevels(d[[f]]); lv <- levels(fx)
    if (length(lv) < 2) stop("must have 2 or more levels", call. = FALSE)
    for (l in lv[-1]) xc[[sprintf("%s: %s – %s", f, l, lv[1])]] <- as.numeric(fx == l)
  }
  X <- do.call(cbind, xc); storage.mode(X) <- "double"
  covs <- names(xc); colnames(X) <- NULL
  p <- length(covs); pf <- length(forced)
  y <- as.numeric(d[[dep]])
  sdx <- apply(X, 2, stats::sd); sdy <- stats::sd(y)
  if (!is.finite(sdy) || sdy == 0) stop("variance is zero", call. = FALSE)
  tss <- sum((y - mean(y))^2)
  fit <- function(S) {
    Xs <- cbind(1, X[, S, drop = FALSE]); q <- qr(Xs)
    dfr <- n - ncol(Xs)
    if (q$rank < ncol(Xs) || dfr < 1) return(NULL)
    b <- qr.coef(q, y); rss <- sum((y - Xs %*% b)^2)
    se <- sqrt(diag(chol2inv(qr.R(q))) * rss / dfr)
    t <- as.numeric(b) / se
    list(S = S, b = as.numeric(b), se = se, t = t, p = 2 * stats::pt(-abs(t), dfr), rss = rss, dfr = dfr, r2 = 1 - rss / tss)
  }
  tolerance <- function(j, S) {
    if (!length(S)) return(1)
    r <- qr.resid(qr(cbind(1, X[, S, drop = FALSE])), X[, j])
    sum(r^2) / sum((X[, j] - mean(X[, j]))^2)
  }
  enter_stats <- function(j, S) {
    tl <- tolerance(j, S)
    if (!is.finite(tl) || tl < 1e-4) return(NULL)
    f <- fit(c(S, j))
    if (is.null(f)) return(NULL)
    i <- length(f$b)
    list(t = f$t[i], p = f$p[i], beta = f$b[i] * sdx[[j]] / sdy, partial = f$t[i] / sqrt(f$t[i]^2 + f$dfr), tol = tl)
  }
  S <- seq_len(pf); models <- list()
  add_model <- function(S, entered, removed) models[[length(models) + 1]] <<- list(f = fit(S), entered = entered, removed = removed)
  if (pf > 0 && is.null(fit(S))) stop("computationally singular", call. = FALSE)
  if (pf > 0 && method != "backward") add_model(S, covs[S], character(0))
  if (method == "backward") {
    S <- seq_len(p)
    if (is.null(fit(S))) stop("computationally singular", call. = FALSE)
    add_model(S, covs, character(0))
  }
  for (iter in seq_len(4 * p + 10)) {
    changed <- FALSE
    if (method != "backward") {
      cand <- setdiff(seq_len(p), S)
      if (length(cand)) {
        ps <- vapply(cand, function(j) { e <- enter_stats(j, S); if (is.null(e)) Inf else e$p }, 0)
        j <- which.min(ps)
        if (length(j) && ps[j] <= pin) { S <- c(S, cand[j]); add_model(S, covs[cand[j]], character(0)); changed <- TRUE }
      }
    }
    if ((method == "stepwise" && changed) || method == "backward") {
      repeat {
        if (length(S) <= pf) break
        ps <- fit(S)$p[-1]; ps[S <= pf] <- -Inf; j <- which.max(ps)
        if (ps[j] < pout) break
        rem <- S[j]; S <- S[-j]
        add_model(S, character(0), covs[rem]); changed <- TRUE
      }
    }
    if (!changed) break
  }
  if (length(models) <= as.integer(pf > 0 && method != "backward")) { if (!length(models)) stop("PU_STEPNONE", call. = FALSE) }
  nm <- length(models)
  mlab <- as.character(seq_len(nm))
  mname <- c(stepwise = "Stepwise", forward = "Forward", backward = "Backward")[[method]]
  crit <- sprintf("Method: %s. Probability of F to enter <= %s, probability of F to remove >= %s", mname, format(pin), format(pout))
  if (method == "forward") crit <- sprintf("Method: Forward. Probability of F to enter <= %s", format(pin))
  if (method == "backward") crit <- sprintf("Method: Backward. Probability of F to remove >= %s", format(pout))
  items <- list()
  items[[1]] <- pu_tbl("entered", "Variables Entered/Removed",
    list(pu_col("model", "Model", "text"), pu_col("entered", "Variables Entered", "text"), pu_col("removed", "Variables Removed", "text")),
    lapply(seq_len(nm), function(i) list(mlab[i], paste(models[[i]]$entered, collapse = ", "), paste(models[[i]]$removed, collapse = ", "))),
    c(sprintf("Dependent variable: %s", dep), crit,
      if (pf > 0) sprintf("Block 1 (method: Enter): %s. These variables stay in every model", paste(forced, collapse = ", ")) else character(0)))
  # 模型摘要
  rows <- list()
  for (i in seq_len(nm)) {
    f <- models[[i]]$f; k <- length(f$S)
    prev_r2 <- if (i == 1) 0 else models[[i - 1]]$f$r2
    prev_k <- if (i == 1) 0 else length(models[[i - 1]]$f$S)
    big <- if (k >= prev_k) f else models[[i - 1]]$f
    df1 <- abs(k - prev_k)
    fch <- if (df1 > 0) (abs(f$r2 - prev_r2) / df1) / ((1 - big$r2) / big$dfr) else NA_real_
    rows[[i]] <- list(mlab[i], sqrt(max(f$r2, 0)), f$r2, 1 - (1 - f$r2) * (n - 1) / f$dfr, sqrt(f$rss / f$dfr), f$r2 - prev_r2, fch, df1, big$dfr,
                      if (is.na(fch)) NA_real_ else stats::pf(fch, df1, big$dfr, lower.tail = FALSE))
  }
  items[[2]] <- pu_tbl("summary", "Model Summary", list(
    pu_col("model", "Model", "text"), pu_col("r", "R"), pu_col("r2", "R²"), pu_col("r2adj", "Adjusted R²"), pu_col("see", "Std. Error of the Estimate"),
    pu_col("r2ch", "R² Change", superTitle = "Change Statistics"), pu_col("fch", "F Change", superTitle = "Change Statistics"),
    pu_col("df1", "df1", "integer", superTitle = "Change Statistics"), pu_col("df2", "df2", "integer", superTitle = "Change Statistics"),
    pu_col("pch", "p", "number", "zto,pvalue", superTitle = "Change Statistics")), rows)
  # ANOVA
  rows <- list()
  for (i in seq_len(nm)) {
    f <- models[[i]]$f; k <- length(f$S); ssr <- tss - f$rss
    fv <- if (k > 0) (ssr / k) / (f$rss / f$dfr) else NA_real_
    rows[[length(rows) + 1]] <- list(mlab[i], "Regression", ssr, k, if (k > 0) ssr / k else NA_real_, fv, if (k > 0) stats::pf(fv, k, f$dfr, lower.tail = FALSE) else NA_real_)
    rows[[length(rows) + 1]] <- list(mlab[i], "Residual", f$rss, f$dfr, f$rss / f$dfr, NA_real_, NA_real_)
    rows[[length(rows) + 1]] <- list(mlab[i], "Total", tss, n - 1, NA_real_, NA_real_, NA_real_)
  }
  t2 <- pu_tbl("anova", "ANOVA", list(
    pu_col("model", "Model", "text"), pu_col("src", "", "text"), pu_col("ss", "Sum of Squares"), pu_col("df", "df", "integer"),
    pu_col("ms", "Mean Square"), pu_col("F", "F"), pu_col("p", "p", "number", "zto,pvalue")), rows)
  t2$columns[[1]]$combineBelow <- TRUE
  items[[3]] <- t2
  # 係數
  alpha <- 1 - ciWidth / 100
  rows <- list()
  for (i in seq_len(nm)) {
    f <- models[[i]]$f
    terms <- c("Intercept", covs[f$S])
    for (r in seq_along(terms)) {
      j <- if (r == 1) NA else f$S[r - 1]
      row <- list(mlab[i], terms[r], f$b[r], f$se[r], if (r == 1) NA_real_ else f$b[r] * sdx[[j]] / sdy, f$t[r], f$p[r])
      if (isTRUE(ci)) { h <- stats::qt(1 - alpha / 2, f$dfr) * f$se[r]; row <- c(row, list(f$b[r] - h, f$b[r] + h)) }
      if (isTRUE(collin)) { tl <- if (r == 1) NA_real_ else tolerance(j, setdiff(f$S, j)); row <- c(row, list(tl, if (is.na(tl)) NA_real_ else 1 / tl)) }
      rows[[length(rows) + 1]] <- row
    }
  }
  cols <- list(pu_col("model", "Model", "text"), pu_col("term", "Predictor", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"),
               pu_col("beta", "Stand. Estimate"), pu_col("t", "t"), pu_col("p", "p", "number", "zto,pvalue"))
  if (isTRUE(ci)) cols <- c(cols, pu_ci_cols(ciWidth))
  if (isTRUE(collin)) cols <- c(cols, list(pu_col("tol", "Tolerance", superTitle = "Collinearity Statistics"), pu_col("vif", "VIF", superTitle = "Collinearity Statistics")))
  t3 <- pu_tbl("coef", "Model Coefficients", cols, rows)
  t3$columns[[1]]$combineBelow <- TRUE
  items[[4]] <- t3
  if (isTRUE(excluded)) {
    rows <- list()
    for (i in seq_len(nm)) {
      S <- models[[i]]$f$S
      for (j in setdiff(seq_len(p), S)) {
        e <- enter_stats(j, S)
        rows[[length(rows) + 1]] <- if (is.null(e)) list(mlab[i], covs[j], NA_real_, NA_real_, NA_real_, NA_real_, tolerance(j, S))
                                    else list(mlab[i], covs[j], e$beta, e$t, e$p, e$partial, e$tol)
      }
    }
    if (length(rows)) {
      t4 <- pu_tbl("excluded", "Excluded Variables", list(
        pu_col("model", "Model", "text"), pu_col("term", "Predictor", "text"), pu_col("beta", "Beta In"), pu_col("t", "t"),
        pu_col("p", "p", "number", "zto,pvalue"), pu_col("partial", "Partial Correlation"), pu_col("tol", "Tolerance")), rows)
      t4$columns[[1]]$combineBelow <- TRUE
      items[[5]] <- t4
    }
  }
  list(title = "Stepwise Linear Regression", items = items, n = n)
}

# ---- 區別分析（線性區別函數；數值與 SPSS DISCRIMINANT 的典型區別函數相同的定義） ----

# 因子各水準對應的原始數值代碼；不是數值變數時回傳 NULL
pu_level_codes <- function(name, levels_kept) {
  v <- .pu$meta[[name]]
  if (is.null(v) || !identical(v$type, "numeric")) return(NULL)
  f <- pu_column(name, "factor")
  x <- pu_column(name, "numeric")
  codes <- sort(unique(x[!is.na(x)]))
  if (length(codes) != nlevels(f)) return(NULL)
  codes[match(levels_kept, levels(f))]
}

pu_an_discrim <- function(data, group, vars, method = "enter", fin = 3.84, fout = 2.71, means = TRUE, univ = TRUE, boxM = FALSE, unstd = FALSE, structure = TRUE, fisher = FALSE, classify = TRUE, loo = FALSE, prior = "equal", plot = FALSE) {
  vars <- as.character(vars)
  ok <- stats::complete.cases(data[, c(group, vars), drop = FALSE])
  d <- data[ok, , drop = FALSE]
  g <- droplevels(d[[group]])
  lv <- levels(g); k <- length(lv); p <- length(vars); n <- nrow(d)
  if (k < 2) stop("must have 2 or more levels", call. = FALSE)
  if (n - k < p || n - k < 1) stop("too few observations", call. = FALSE)
  X <- as.matrix(d[, vars, drop = FALSE]); storage.mode(X) <- "double"
  ng <- as.numeric(table(g))
  gm <- rowsum(X, g, reorder = TRUE) / ng
  grand <- colMeans(X)
  W <- crossprod(X - gm[as.integer(g), , drop = FALSE])
  Tm <- crossprod(sweep(X, 2, grand))
  B <- Tm - W
  if (any(diag(W) <= 0)) stop("variance is zero", call. = FALSE)
  items <- list()
  add <- function(x) if (!is.null(x)) items[[length(items) + 1]] <<- x
  if (isTRUE(means)) {
    rows <- list()
    for (i in seq_len(k)) for (v in seq_len(p)) {
      xv <- X[as.integer(g) == i, v]
      rows[[length(rows) + 1]] <- list(lv[i], vars[v], mean(xv), stats::sd(xv), length(xv))
    }
    for (v in seq_len(p)) rows[[length(rows) + 1]] <- list("Total", vars[v], mean(X[, v]), stats::sd(X[, v]), n)
    t <- pu_tbl("gstats", "Group Statistics", list(pu_col("group", group, "text"), pu_col("var", "", "text"), pu_col("mean", "Mean"), pu_col("sd", "SD"), pu_col("n", "N", "integer")), rows)
    t$columns[[1]]$combineBelow <- TRUE
    add(t)
  }
  if (isTRUE(univ)) {
    rows <- lapply(seq_len(p), function(v) {
      wl <- W[v, v] / Tm[v, v]; f <- ((Tm[v, v] - W[v, v]) / (k - 1)) / (W[v, v] / (n - k))
      list(vars[v], wl, f, k - 1, n - k, stats::pf(f, k - 1, n - k, lower.tail = FALSE))
    })
    add(pu_tbl("univ", "Tests of Equality of Group Means", list(pu_col("var", "", "text"), pu_col("wilks", "Wilks' Lambda"), pu_col("F", "F"),
      pu_col("df1", "df1", "integer"), pu_col("df2", "df2", "integer"), pu_col("p", "p", "number", "zto,pvalue")), rows))
  }
  if (identical(method, "stepwise")) {
    # SPSS 的逐步法（Wilks' lambda）：每一步先移除「移除的 F」小於 fout 的變數，再加入「進入的 F」最大且不小於 fin 的變數
    if (fin <= fout) stop("PU_STEPFIN", call. = FALSE)
    ldet <- function(M, S) as.numeric(determinant(M[S, S, drop = FALSE], logarithm = TRUE)$modulus)
    wl <- function(S) if (!length(S)) 1 else exp(ldet(W, S) - ldet(Tm, S))
    f_enter <- function(j, S) { q <- length(S); lp <- wl(c(S, j)) / wl(S); ((n - k - q) / (k - 1)) * (1 - lp) / lp }
    f_remove <- function(j, S) { q <- length(S); lp <- wl(S) / wl(setdiff(S, j)); ((n - k - q + 1) / (k - 1)) * (1 - lp) / lp }
    tol <- function(j, S) { SJ <- c(S, j); inv <- tryCatch(solve(W[SJ, SJ, drop = FALSE]), error = function(e) NULL); if (is.null(inv)) 0 else 1 / (inv[length(SJ), length(SJ)] * W[j, j]) }
    S <- integer(0); steps <- list()
    for (iter in seq_len(4 * p + 10)) {
      changed <- FALSE
      if (length(S) > 1) {
        fr <- vapply(S, function(j) f_remove(j, S), 0)
        if (min(fr) < fout) {
          j <- S[which.min(fr)]; S <- setdiff(S, j)
          steps[[length(steps) + 1]] <- list(length(steps) + 1L, "", vars[j], wl(S), min(fr), length(S))
          changed <- TRUE
        }
      }
      cand <- setdiff(seq_len(p), S)
      if (length(cand) && n - k - length(S) >= 1) {
        fe <- vapply(cand, function(j) if (tol(j, S) < 0.001) -Inf else f_enter(j, S), 0)
        if (max(fe) >= fin) {
          j <- cand[which.max(fe)]; S <- c(S, j)
          steps[[length(steps) + 1]] <- list(length(steps) + 1L, vars[j], "", wl(S), max(fe), length(S))
          changed <- TRUE
        }
      }
      if (!changed) break
    }
    if (!length(S)) stop("PU_STEPNONE", call. = FALSE)
    add(pu_tbl("steps", "Variables Entered/Removed", list(pu_col("step", "Step", "integer"), pu_col("entered", "Variables Entered", "text"), pu_col("removed", "Variables Removed", "text"),
      pu_col("wilks", "Wilks' Lambda"), pu_col("f", "F to Enter/Remove"), pu_col("nv", "Number of Variables", "integer")), steps,
      c("At each step, the variable that minimizes the overall Wilks' Lambda is entered", sprintf("Minimum partial F to enter is %s; maximum partial F to remove is %s", format(fin), format(fout)))))
    rest <- setdiff(seq_len(p), S)
    rows <- c(lapply(S, function(j) list(vars[j], "In the analysis", tol(j, setdiff(S, j)), if (length(S) > 1) f_remove(j, S) else f_enter(j, integer(0)))),
              lapply(rest, function(j) list(vars[j], "Not in the analysis", tol(j, S), f_enter(j, S))))
    add(pu_tbl("stepvars", "Variables in the Analysis", list(pu_col("var", "", "text"), pu_col("st", "Status", "text"), pu_col("tol", "Tolerance"), pu_col("f", "F to Enter/Remove")), rows))
    S <- sort(S)
    vars <- vars[S]; p <- length(vars); X <- X[, S, drop = FALSE]; grand <- grand[S]; gm <- gm[, S, drop = FALSE]
    W <- W[S, S, drop = FALSE]; Tm <- Tm[S, S, drop = FALSE]; B <- Tm - W
  }
  if (isTRUE(boxM)) {
    Sp <- W / (n - k)
    gi <- as.integer(g)
    ld <- vapply(seq_len(k), function(i) {
      if (ng[i] <= p) return(NA_real_)
      Si <- stats::cov(X[gi == i, , drop = FALSE])
      dt <- determinant(Si, logarithm = TRUE)
      if (dt$sign <= 0 || !is.finite(dt$modulus)) NA_real_ else as.numeric(dt$modulus)
    }, 0)
    if (anyNA(ld)) {
      add(list(type = "text", name = "pu_note", title = "", content = "PU_BOXM_SINGULAR"))
    } else {
      M <- (n - k) * as.numeric(determinant(Sp, logarithm = TRUE)$modulus) - sum((ng - 1) * ld)
      c1 <- (sum(1 / (ng - 1)) - 1 / (n - k)) * (2 * p^2 + 3 * p - 1) / (6 * (p + 1) * (k - 1))
      c2 <- (sum(1 / (ng - 1)^2) - 1 / (n - k)^2) * (p - 1) * (p + 2) / (6 * (k - 1))
      df1 <- p * (p + 1) * (k - 1) / 2
      if (c2 > c1^2) { df2 <- (df1 + 2) / (c2 - c1^2); Fv <- M * (1 - c1 - df1 / df2) / df1 }
      else { df2 <- (df1 + 2) / (c1^2 - c2); bb <- df2 / (1 - c1 + 2 / df2); Fv <- df2 * M / (df1 * (bb - M)) }
      add(pu_tbl("boxM", "Box's Test of Equality of Covariance Matrices", list(pu_col("m", "Box's M"), pu_col("F", "F"), pu_col("df1", "df1", "integer"), pu_col("df2", "df2"), pu_col("p", "p", "number", "zto,pvalue")),
        list(list(M, Fv, df1, df2, stats::pf(Fv, df1, df2, lower.tail = FALSE))), "Tests the null hypothesis of equal population covariance matrices"))
    }
  }
  U <- tryCatch(chol(W), error = function(e) stop("computationally singular", call. = FALSE))
  Ui <- backsolve(U, diag(p))
  ev <- eigen(t(Ui) %*% B %*% Ui, symmetric = TRUE)
  nf <- min(k - 1, p)
  lam <- pmax(ev$values[seq_len(nf)], 0)
  raw <- Ui %*% ev$vectors[, seq_len(nf), drop = FALSE] * sqrt(n - k)
  std <- raw * sqrt(diag(W) / (n - k))
  # 正負號：讓每個函數中絕對值最大的標準化係數為正
  for (j in seq_len(nf)) if (std[which.max(abs(std[, j])), j] < 0) { raw[, j] <- -raw[, j]; std[, j] <- -std[, j] }
  const <- -as.numeric(grand %*% raw)
  fn <- as.character(seq_len(nf))
  fcols <- function(prefix = "f") lapply(seq_len(nf), function(j) pu_col(paste0(prefix, j), fn[j], superTitle = "Function"))
  tot <- sum(lam)
  add(pu_tbl("eigen", "Eigenvalues", list(pu_col("fn", "Function", "text"), pu_col("ev", "Eigenvalue"), pu_col("pc", "% of Variance", "number", "pc"),
    pu_col("cum", "Cumulative %", "number", "pc"), pu_col("cc", "Canonical Correlation")),
    lapply(seq_len(nf), function(j) list(fn[j], lam[j], if (tot > 0) lam[j] / tot else NA_real_, if (tot > 0) sum(lam[seq_len(j)]) / tot else NA_real_, sqrt(lam[j] / (1 + lam[j]))))))
  add(pu_tbl("wilks", "Wilks' Lambda", list(pu_col("test", "Test of Function(s)", "text"), pu_col("wilks", "Wilks' Lambda"), pu_col("chi", "χ²"),
    pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")),
    lapply(seq_len(nf), function(m) {
      wl <- prod(1 / (1 + lam[m:nf])); chi <- -(n - 1 - (p + k) / 2) * log(wl); df <- (p - m + 1) * (k - m)
      list(if (m < nf) sprintf("%d through %d", m, nf) else as.character(m), wl, chi, df, stats::pchisq(chi, df, lower.tail = FALSE))
    })))
  mat <- function(name, title, M, rn, notes = character(0)) pu_tbl(name, title, c(list(pu_col("var", "", "text")), fcols()),
    lapply(seq_len(nrow(M)), function(i) c(list(rn[i]), as.list(unname(M[i, ])))), notes)
  add(mat("std", "Standardized Canonical Discriminant Function Coefficients", std, vars))
  if (isTRUE(structure)) {
    sdw <- sqrt(diag(W))
    add(mat("struct", "Structure Matrix", (W / outer(sdw, sdw)) %*% std, vars, "Pooled within-groups correlations between discriminating variables and standardized canonical discriminant functions"))
  }
  if (isTRUE(unstd)) add(mat("unstd", "Canonical Discriminant Function Coefficients", rbind(raw, const), c(vars, "(Constant)"), "Unstandardized coefficients"))
  cent <- sweep(gm, 2, grand) %*% raw
  t <- mat("centroids", "Functions at Group Centroids", cent, lv)
  t$columns[[1]]$title <- group
  add(t)
  if (isTRUE(fisher)) {
    # Fisher 線性區別（分類）函數：每一組一條，觀察值歸入函數值最大的那一組
    Spi <- solve(W / (n - k))
    cf <- Spi %*% t(gm)
    prf <- if (identical(prior, "size")) ng / n else rep(1 / k, k)
    cst <- -0.5 * colSums(t(gm) * cf) + log(prf)
    Mf <- rbind(cf, cst)
    rn <- c(vars, "(Constant)")
    add(pu_tbl("fisher", "Classification Function Coefficients", c(list(pu_col("var", "", "text")), lapply(seq_len(k), function(j) pu_col(paste0("g", j), lv[j], superTitle = group))),
      lapply(seq_len(nrow(Mf)), function(i) c(list(rn[i]), as.list(unname(Mf[i, ])))), "Fisher's linear discriminant functions"))
  }
  saved <- list()
  Z <- sweep(X, 2, grand) %*% raw
  if (isTRUE(classify)) {
    pr <- if (identical(prior, "size")) ng / n else rep(1 / k, k)
    d2 <- vapply(seq_len(k), function(i) rowSums(sweep(Z, 2, cent[i, ])^2), numeric(n))
    if (is.null(dim(d2))) d2 <- matrix(d2, nrow = n)
    score <- sweep(-d2 / 2, 2, log(pr), "+")
    pred <- max.col(score, ties.method = "first")
    tab <- table(factor(as.integer(g), levels = seq_len(k)), factor(pred, levels = seq_len(k)))
    pcols <- function(type, format) c(list(pu_col("actual", group, "text")),
      lapply(seq_len(k), function(j) pu_col(paste0("p", j), lv[j], type, format, superTitle = "Predicted Group Membership")), list(pu_col("total", "Total", type, format)))
    add(pu_tbl("class", "Classification Results", pcols("integer", ""),
      lapply(seq_len(k), function(i) c(list(lv[i]), as.list(as.integer(tab[i, ])), list(as.integer(ng[i])))), c(
      sprintf("%.1f%% of original grouped cases correctly classified", 100 * sum(diag(tab)) / n),
      if (identical(prior, "size")) "Prior probabilities computed from group sizes" else "Prior probabilities: all groups equal")))
    add(pu_tbl("classPc", "Classification Results (%)", pcols("number", "pc"),
      lapply(seq_len(k), function(i) c(list(lv[i]), as.list(as.numeric(tab[i, ]) / ng[i]), list(1)))))
    if (isTRUE(loo)) {
      # 逐一剔除（交叉驗證）：每個觀察值都以「不含自己」的資料所得的函數分類
      gi <- as.integer(g); cv <- integer(n)
      for (i in seq_len(n)) {
        a <- gi[i]
        if (ng[a] < 2) { cv[i] <- NA_integer_; next }
        dv <- X[i, ] - gm[a, ]
        Wi <- W - (ng[a] / (ng[a] - 1)) * tcrossprod(dv)
        gmi <- gm; gmi[a, ] <- (ng[a] * gm[a, ] - X[i, ]) / (ng[a] - 1)
        Si <- tryCatch(solve(Wi / (n - 1 - k)), error = function(e) NULL)
        if (is.null(Si)) { cv[i] <- NA_integer_; next }
        ngi <- ng; ngi[a] <- ngi[a] - 1
        pri <- if (identical(prior, "size")) ngi / (n - 1) else pr
        dd <- vapply(seq_len(k), function(j) { z <- X[i, ] - gmi[j, ]; as.numeric(t(z) %*% Si %*% z) }, 0)
        cv[i] <- which.max(-dd / 2 + log(pri))
      }
      okc <- !is.na(cv)
      tabc <- table(factor(gi[okc], levels = seq_len(k)), factor(cv[okc], levels = seq_len(k)))
      ngc <- as.numeric(rowSums(tabc))
      add(pu_tbl("classCv", "Classification Results (Cross-validated)", pcols("integer", ""),
        lapply(seq_len(k), function(i) c(list(lv[i]), as.list(as.integer(tabc[i, ])), list(as.integer(ngc[i])))), c(
        sprintf("%.1f%% of cross-validated grouped cases correctly classified", 100 * sum(diag(tabc)) / sum(tabc)),
        "In cross validation, each case is classified by the functions derived from all cases other than that case")))
      add(pu_tbl("classCvPc", "Classification Results (Cross-validated, %)", pcols("number", "pc"),
        lapply(seq_len(k), function(i) c(list(lv[i]), as.list(as.numeric(tabc[i, ]) / ngc[i]), list(1)))))
    }
    codes <- pu_level_codes(group, lv)
    member <- rep(NA_real_, nrow(data)); member[ok] <- if (is.null(codes)) pred else codes[pred]
    saved[[1]] <- list(name = "預測組別", label = sprintf("區別分析的預測組別（%s）", group), values = member)
  }
  sc <- rep(NA_real_, nrow(data)); sc[ok] <- Z[, 1]
  saved[[length(saved) + 1]] <- list(name = "區別分數1", label = "區別函數 1 的分數", values = sc)
  if (isTRUE(plot)) {
    gg <- asNamespace("ggplot2")
    shapes <- rep(c(1, 16, 2, 17, 0, 15, 5, 4), length.out = k)
    add(pu_plot("scores", "Canonical Discriminant Functions", 480, 380, function() {
      if (nf >= 2) {
        dd <- data.frame(x = Z[, 1], y = Z[, 2], g = g)
        cd <- data.frame(x = cent[, 1], y = cent[, 2])
        pl <- gg$ggplot(dd, gg$aes(x = x, y = y, shape = g)) + gg$geom_point(size = 2, colour = "grey25") +
          gg$geom_point(data = cd, gg$aes(x = x, y = y), inherit.aes = FALSE, shape = 3, size = 5, stroke = 1.5, colour = "black") +
          gg$scale_shape_manual(values = shapes) + gg$labs(x = "函數 1", y = "函數 2", shape = pu_label(group)) + pu_theme()
      } else {
        dd <- data.frame(x = Z[, 1], g = g)
        pl <- gg$ggplot(dd, gg$aes(x = g, y = x)) + gg$geom_boxplot(fill = "grey72", colour = "grey15", width = 0.5, outlier.shape = 1) +
          gg$labs(x = pu_label(group), y = "區別函數 1 的分數") + pu_theme()
      }
      print(pl)
    }))
  }
  list(title = "Discriminant Analysis", items = items, saved = saved, n = n)
}

# ---- 線性混合模型（lmerTest::lmer；固定效果以 Satterthwaite 自由度檢定） ----

# 固定效果的公式右邊。inter："none" 只有主效果；"factors" 因子之間的完全因子設計；"all2" 所有二因子交互作用
pu_mixed_rhs <- function(cs, fs, inter) {
  if (identical(inter, "all2") && length(c(cs, fs)) > 1) return(sprintf("(%s)^2", paste(c(cs, fs), collapse = " + ")))
  parts <- cs
  if (length(fs)) parts <- c(parts, if (identical(inter, "factors") && length(fs) > 1) paste(fs, collapse = " * ") else fs)
  if (length(parts)) paste(parts, collapse = " + ") else "1"
}

# 效果名稱（v1:v2）換回變數名稱
pu_term_label <- function(tn, back) {
  if (tn == "(Intercept)") return("Intercept")
  paste(vapply(strsplit(tn, ":", fixed = TRUE)[[1]], function(x) if (x %in% names(back)) back[[x]] else x, ""), collapse = " ✻ ")
}

# 係數名稱（v1_L2:v3）換成「變數: 類別 – 參照類別」；levs：安全名稱 -> 原本的類別標籤（最後一個是參照組）
pu_coef_label <- function(tn, back, levs) {
  if (tn == "(Intercept)") return("Intercept")
  paste(vapply(strsplit(tn, ":", fixed = TRUE)[[1]], function(x) {
    m <- regmatches(x, regexec("^(v[0-9]+)_L([0-9]+)$", x))[[1]]
    if (length(m) == 3 && !is.null(levs[[m[2]]])) {
      lv <- levs[[m[2]]]
      sprintf("%s: %s – %s", back[[m[2]]], lv[as.integer(m[3])], attr(lv, "ref"))
    } else if (x %in% names(back)) back[[x]] else x
  }, ""), collapse = " ✻ ")
}

# 把因子的類別改成 _L1、_L2…（係數名稱才能可靠地還原），並設定對比。
# ref："last"／"first" 為指標對比的參照組；sum = TRUE 改用偏差對比（Type III 檢定用）
pu_code_factor <- function(f, ref = "last", sum = FALSE) {
  f <- droplevels(f)
  nl <- nlevels(f)
  if (nl < 2) stop("must have 2 or more levels", call. = FALSE)
  lv <- levels(f)
  levels(f) <- paste0("_L", seq_len(nl))
  base <- if (identical(ref, "first")) 1L else nl
  stats::contrasts(f) <- if (sum) stats::contr.sum(nl) else stats::contr.treatment(levels(f), base = base)
  attr(lv, "ref") <- lv[base]
  list(f = f, levels = lv)
}

# SPSS 的資訊準則：REML 時只計共變數參數的個數，且以 n - p 取代 n
pu_spss_ic <- function(ll, ncov, pfix, n, reml) {
  d <- if (reml) ncov else ncov + pfix
  list(aic = -2 * ll + 2 * d, bic = -2 * ll + d * log(if (reml) n - pfix else n))
}

pu_an_mixed <- function(data, dep, cluster, covs = character(0), factors = character(0), slopes = character(0), cluster2 = NULL,
                        inter = "none", repeated = NULL, covtype = "none", reml = TRUE, ci = FALSE, ciWidth = 95, icc = TRUE) {
  covs <- as.character(covs); factors <- as.character(factors); slopes <- intersect(as.character(slopes), covs)
  has2 <- !is.null(cluster2) && length(cluster2) == 1 && nzchar(cluster2) && !identical(cluster2, cluster)
  has_rep <- !is.null(repeated) && length(repeated) == 1 && nzchar(repeated) && !identical(covtype, "none")
  used <- unique(c(dep, cluster, covs, factors, if (has2) cluster2, if (has_rep) repeated))
  d <- data[stats::complete.cases(data[, used, drop = FALSE]), used, drop = FALSE]
  n <- nrow(d)
  safe <- stats::setNames(paste0("v", seq_along(used)), used)
  back <- stats::setNames(names(safe), unname(safe))
  names(d) <- unname(safe[names(d)])
  d[[safe[[cluster]]]] <- droplevels(as.factor(d[[safe[[cluster]]]]))
  if (has2) d[[safe[[cluster2]]]] <- droplevels(as.factor(d[[safe[[cluster2]]]]))
  ngrp <- nlevels(d[[safe[[cluster]]]])
  if (ngrp < 2 || ngrp >= n) stop("PU_MIXEDGROUPS", call. = FALSE)
  tindex <- if (has_rep) as.integer(droplevels(as.factor(d[[safe[[repeated]]]]))) else NULL
  # 兩份資料：指標對比（參數估計；最後一組為參照，與 SPSS 相同）與偏差對比（Type III 檢定）
  d_trt <- d; d_sum <- d; levs <- list()
  for (f in factors) {
    sf <- safe[[f]]
    a <- pu_code_factor(d[[sf]], "last", FALSE)
    d_trt[[sf]] <- a$f; levs[[sf]] <- a$levels
    d_sum[[sf]] <- pu_code_factor(d[[sf]], "last", TRUE)$f
  }
  rhs <- pu_mixed_rhs(unname(safe[covs]), unname(safe[factors]), inter)
  alpha <- 1 - ciWidth / 100
  items <- list()
  info_tbl <- function(rows) pu_tbl("info", "Model Info", list(pu_col("k", "", "text"), pu_col("v", "", "text")), rows,
    "AIC and BIC follow the SPSS definitions (with REML only the covariance parameters are counted)")
  f3 <- function(x) formatC(x, digits = 3, format = "f")
  est <- if (isTRUE(reml)) "Restricted maximum likelihood (REML)" else "Maximum likelihood (ML)"
  fixed_tbl <- function(co_rows, note = character(0)) {
    cols <- list(pu_col("term", "", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"), pu_col("df", "df"), pu_col("t", "t"), pu_col("p", "p", "number", "zto,pvalue"))
    if (isTRUE(ci)) cols <- c(cols[1:3], pu_ci_cols(ciWidth), cols[4:6])
    pu_tbl("fixed", "Fixed Effects Parameter Estimates", cols, lapply(co_rows, function(r) {
      row <- list(pu_coef_label(r$term, back, levs), r$b, r$se)
      if (isTRUE(ci)) { h <- stats::qt(1 - alpha / 2, r$df) * r$se; row <- c(row, list(r$b - h, r$b + h)) }
      c(row, list(r$df, r$t, r$p))
    }), c(note, if (length(factors)) "Categorical predictors use indicator contrasts: each level is compared with the last level (reference)" else character(0)))
  }

  if (has_rep) {
    # 重複量數的殘差共變數結構（SPSS MIXED 的 REPEATED 子指令）：以 nlme::gls 估計，不另加隨機效果
    subj <- safe[[cluster]]
    key <- paste(d[[subj]], tindex, sep = "\r")
    if (anyDuplicated(key)) stop("PU_REPDUP", call. = FALSE)
    nt <- max(tindex)
    for (nm in c("d_trt", "d_sum")) {
      dd <- get(nm); dd$.t <- tindex; dd$.tf <- factor(tindex)
      o <- order(dd[[subj]], dd$.t); dd <- dd[o, , drop = FALSE]
      assign(nm, dd)
    }
    cform <- stats::as.formula(sprintf("~ .t | %s", subj))
    cor <- switch(covtype,
      cs = nlme::corCompSymm(form = stats::as.formula(sprintf("~ 1 | %s", subj))),
      ar1 = nlme::corAR1(form = cform),
      un = nlme::corSymm(form = cform),
      stop("PU_BADMETHOD", call. = FALSE))
    fml <- stats::as.formula(sprintf("%s ~ %s", safe[[dep]], rhs))
    fit <- function(dd) {
      args <- list(model = fml, data = dd, correlation = cor, method = if (isTRUE(reml)) "REML" else "ML")
      if (covtype == "un") args$weights <- nlme::varIdent(form = ~ 1 | .tf)
      do.call(nlme::gls, args)
    }
    m <- fit(d_trt)
    ma <- if (length(factors)) fit(d_sum) else m
    tt <- summary(m)$tTable
    pfix <- nrow(tt)
    ncov <- switch(covtype, cs = 2, ar1 = 2, un = nt * (nt + 1) / 2)
    ll <- as.numeric(stats::logLik(m))
    ic <- pu_spss_ic(ll, ncov, pfix, n, isTRUE(reml))
    clab <- c(cs = "Compound symmetry", ar1 = "First-order autoregressive AR(1)", un = "Unstructured")[[covtype]]
    items[[1]] <- info_tbl(list(
      list("Estimation", est), list("Number of observations", format(n)), list(sprintf("Number of subjects (%s)", cluster), format(ngrp)),
      list(sprintf("Repeated measures (%s)", repeated), format(nt)), list("Repeated covariance type", clab),
      list("-2 Log Likelihood", f3(-2 * ll)), list("AIC", f3(ic$aic)), list("BIC", f3(ic$bic))))
    an <- as.data.frame(stats::anova(ma, type = "marginal"))
    an <- an[rownames(an) != "(Intercept)", , drop = FALSE]
    dfr <- n - pfix
    if (nrow(an)) items[[length(items) + 1]] <- pu_tbl("anova", "Fixed Effects Omnibus Tests", list(
      pu_col("term", "", "text"), pu_col("F", "F"), pu_col("df1", "Num df", "integer"), pu_col("df2", "Den df"), pu_col("p", "p", "number", "zto,pvalue")),
      lapply(seq_len(nrow(an)), function(i) list(pu_term_label(rownames(an)[i], back), an[i, "F-value"], an[i, "numDF"], dfr, an[i, "p-value"])),
      "Denominator degrees of freedom are the residual degrees of freedom (n - p); SPSS uses the Satterthwaite approximation")
    items[[length(items) + 1]] <- fixed_tbl(lapply(seq_len(nrow(tt)), function(i) list(term = rownames(tt)[i], b = tt[i, "Value"], se = tt[i, "Std.Error"], df = dfr, t = tt[i, "t-value"], p = tt[i, "p-value"])))
    s2 <- m$sigma^2
    rho <- as.numeric(stats::coef(m$modelStruct$corStruct, unconstrained = FALSE))
    rows <- if (covtype == "cs") list(list("CS diagonal offset", s2 * (1 - rho)), list("CS covariance", s2 * rho))
            else if (covtype == "ar1") list(list("AR1 diagonal", s2), list("AR1 rho", rho))
            else {
              cnt <- table(d_trt[[subj]])
              full <- names(cnt)[cnt == nt]
              if (!length(full)) list() else {
                V <- as.matrix(unclass(nlme::getVarCov(m, individual = full[1])))
                out <- list()
                for (i in seq_len(nt)) for (j in seq_len(i)) out[[length(out) + 1]] <- list(sprintf("UN (%d,%d)", i, j), V[i, j])
                out
              }
            }
    if (length(rows)) items[[length(items) + 1]] <- pu_tbl("covpar", "Covariance Parameter Estimates", list(pu_col("par", "Parameter", "text"), pu_col("est", "Estimate")), rows,
      sprintf("Repeated measures: %s within %s", repeated, cluster))
    return(list(title = "Linear Mixed Model", items = items, n = n))
  }

  rand <- sprintf("(1%s | %s)", if (length(slopes)) paste0(" + ", paste(unname(safe[slopes]), collapse = " + ")) else "", safe[[cluster]])
  if (has2) rand <- paste(rand, sprintf("(1 | %s)", safe[[cluster2]]), sep = " + ")
  fml <- stats::as.formula(sprintf("%s ~ %s + %s", safe[[dep]], rhs, rand))
  m <- lmerTest::lmer(fml, data = d_trt, REML = isTRUE(reml))
  ma <- if (length(factors)) lmerTest::lmer(fml, data = d_sum, REML = isTRUE(reml)) else m
  ll <- as.numeric(stats::logLik(m))
  vcall <- as.data.frame(lme4::VarCorr(m))
  pfix <- length(lme4::fixef(m))
  ic <- pu_spss_ic(ll, nrow(vcall), pfix, n, isTRUE(reml))
  items[[1]] <- info_tbl(c(list(
    list("Estimation", est),
    list("Number of observations", format(n)),
    list(sprintf("Number of groups (%s)", cluster), format(ngrp))),
    if (has2) list(list(sprintf("Number of groups (%s)", cluster2), format(nlevels(d[[safe[[cluster2]]]])))) else list(),
    list(list("-2 Log Likelihood", f3(-2 * ll)), list("AIC", f3(ic$aic)), list("BIC", f3(ic$bic)))))
  if (rhs != "1") {
    an <- as.data.frame(stats::anova(ma, type = 3, ddf = "Satterthwaite"))
    items[[length(items) + 1]] <- pu_tbl("anova", "Fixed Effects Omnibus Tests", list(
      pu_col("term", "", "text"), pu_col("F", "F"), pu_col("df1", "Num df", "integer"), pu_col("df2", "Den df"), pu_col("p", "p", "number", "zto,pvalue")),
      lapply(seq_len(nrow(an)), function(i) list(pu_term_label(rownames(an)[i], back), an[i, "F value"], an[i, "NumDF"], an[i, "DenDF"], an[i, "Pr(>F)"])),
      "Satterthwaite method for degrees of freedom")
  }
  co <- as.data.frame(stats::coef(summary(m)))
  items[[length(items) + 1]] <- fixed_tbl(lapply(seq_len(nrow(co)), function(i) list(term = rownames(co)[i], b = co[i, "Estimate"], se = co[i, "Std. Error"], df = co[i, "df"], t = co[i, "t value"], p = co[i, "Pr(>|t|)"])))
  vc <- vcall[is.na(vcall$var2), , drop = FALSE]
  rows <- lapply(seq_len(nrow(vc)), function(i) {
    isres <- vc$grp[i] == "Residual"
    list(if (isres) "Residual" else if (vc$grp[i] %in% names(back)) back[[vc$grp[i]]] else vc$grp[i], if (isres) "" else pu_term_label(vc$var1[i], back), vc$vcov[i], vc$sdcor[i])
  })
  notes <- character(0)
  if (isTRUE(icc) && !length(slopes)) {
    ve <- vc$vcov[vc$grp == "Residual"][1]; tot <- sum(vc$vcov)
    for (i in which(vc$grp != "Residual")) notes <- c(notes, sprintf("ICC (%s) = %.3f", back[[vc$grp[i]]], vc$vcov[i] / tot))
  }
  if (lme4::isSingular(m)) notes <- c(notes, "The model fit is singular: a random-effect variance is estimated as zero")
  items[[length(items) + 1]] <- pu_tbl("random", "Random Components", list(
    pu_col("grp", "Groups", "text"), pu_col("name", "Name", "text"), pu_col("var", "Variance"), pu_col("sd", "SD")), rows, notes)
  list(title = "Linear Mixed Model", items = items, n = n)
}

# ---- 存活分析：Kaplan-Meier 與 Cox 迴歸（survival 套件） ----

pu_surv_data <- function(data, time, status, event, extra = character(0)) {
  used <- unique(c(time, status, extra))
  ok <- stats::complete.cases(data[, used, drop = FALSE])
  d <- data[ok, used, drop = FALSE]
  t <- as.numeric(d[[time]])
  if (any(t < 0)) stop("PU_SURVNEG", call. = FALSE)
  st <- d[[status]]
  ev <- if (is.factor(st)) as.character(st) == as.character(event) else as.numeric(st) == suppressWarnings(as.numeric(event))
  ev[is.na(ev)] <- FALSE
  if (!any(ev)) stop("PU_SURVNOEVENT", call. = FALSE)
  list(d = d, t = t, ev = ev, ok = ok)
}

# 加權對數等級檢定：weight = 1（Log Rank）、n（Breslow）、sqrt(n)（Tarone-Ware）。
# strata：分層因子；各層的 U 與 V 相加（合併各層的檢定）
pu_logrank <- function(t, ev, g, kind, strata = NULL) {
  g <- droplevels(g)
  k <- nlevels(g); gi <- as.integer(g)
  U <- numeric(k); V <- matrix(0, k, k)
  sl <- if (is.null(strata)) list(seq_along(t)) else split(seq_along(t), droplevels(strata))
  for (idx in sl) {
    ts <- t[idx]; es <- ev[idx]; gs <- gi[idx]
    for (tt in sort(unique(ts[es]))) {
      risk <- ts >= tt
      nj <- tabulate(gs[risk], k); nt <- sum(nj)
      dj <- tabulate(gs[es & ts == tt], k); dt <- sum(dj)
      w <- switch(kind, breslow = nt, tarone = sqrt(nt), 1)
      U <- U + w * (dj - nj * dt / nt)
      if (nt > 1) V <- V + w^2 * dt * (nt - dt) / (nt - 1) * (diag(nj / nt, k) - outer(nj, nj) / nt^2)
    }
  }
  i <- seq_len(k - 1)
  chi <- tryCatch(as.numeric(t(U[i]) %*% solve(V[i, i, drop = FALSE], U[i])), error = function(e) NA_real_)
  list(chi = chi, df = k - 1, p = stats::pchisq(chi, k - 1, lower.tail = FALSE))
}

# 中位數與標準誤（SPSS 的定義）：中位數是累積存活機率第一次降到 0.5 以下（含）的時間；
# 標準誤 = se(S(t)) / f(t)，f(t) 以 S 在 0.55 與 0.45 附近兩點之間的斜率估計
pu_km_median <- function(fit) {
  tt <- fit$time; S <- fit$surv
  seS <- fit$std.err * S
  i <- which(S <= 0.5)[1]
  if (is.na(i)) return(c(NA_real_, NA_real_))
  med <- tt[i]
  iu <- which(S >= 0.55); il <- which(S <= 0.45)
  tu <- if (length(iu)) tt[max(iu)] else 0
  Su <- if (length(iu)) S[max(iu)] else 1
  tl <- if (length(il)) tt[min(il)] else tt[length(tt)]
  Sl <- if (length(il)) S[min(il)] else S[length(S)]
  f <- if (tl > tu) (Su - Sl) / (tl - tu) else NA_real_
  se <- if (is.finite(f) && f > 0 && is.finite(seS[i])) seS[i] / f else NA_real_
  c(med, se)
}

pu_an_km <- function(data, time, status, event = 1, group = NULL, strata = NULL, tests = c("logrank"), pairwise = FALSE, table = FALSE, plot = TRUE, ciPlot = FALSE, censorMarks = TRUE) {
  has_g <- !is.null(group) && length(group) == 1 && nzchar(group)
  has_s <- has_g && !is.null(strata) && length(strata) == 1 && nzchar(strata) && !identical(strata, group)
  sd <- pu_surv_data(data, time, status, event, c(if (has_g) group, if (has_s) strata))
  t <- sd$t; ev <- sd$ev
  g <- if (has_g) droplevels(sd$d[[group]]) else factor(rep("Overall", length(t)))
  st <- if (has_s) droplevels(sd$d[[strata]]) else NULL
  lv <- levels(g); k <- length(lv); n <- length(t)
  S <- survival::Surv(t, ev)
  fits <- lapply(lv, function(l) survival::survfit(S[g == l] ~ 1, conf.type = "log"))
  all_fit <- survival::survfit(S ~ 1, conf.type = "log")
  items <- list()
  # 觀察值處理摘要
  cs <- function(lab, idx) list(lab, sum(idx), sum(ev[idx]), sum(!ev[idx]), sum(!ev[idx]) / sum(idx))
  rows <- lapply(seq_len(k), function(i) cs(lv[i], g == lv[i]))
  if (k > 1) rows[[k + 1]] <- cs("Overall", rep(TRUE, n))
  items[[1]] <- pu_tbl("cases", "Case Processing Summary", list(
    pu_col("group", if (has_g) group else "", "text"), pu_col("n", "Total N", "integer"), pu_col("events", "N of Events", "integer"),
    pu_col("cens", "N", "integer", superTitle = "Censored"), pu_col("censpc", "Percent", "number", "pc", superTitle = "Censored")), rows)
  # 存活時間的平均數與中位數
  z <- stats::qnorm(0.975)
  ms <- function(lab, fit) {
    tb <- summary(fit, rmean = "individual")$table
    md <- pu_km_median(fit)
    list(lab, tb[["rmean"]], tb[["se(rmean)"]], tb[["rmean"]] - z * tb[["se(rmean)"]], tb[["rmean"]] + z * tb[["se(rmean)"]],
         md[1], md[2], md[1] - z * md[2], md[1] + z * md[2])
  }
  rows <- lapply(seq_len(k), function(i) ms(lv[i], fits[[i]]))
  if (k > 1) rows[[k + 1]] <- ms("Overall", all_fit)
  items[[2]] <- pu_tbl("means", "Means and Medians for Survival Time", list(
    pu_col("group", if (has_g) group else "", "text"),
    pu_col("mean", "Estimate", superTitle = "Mean"), pu_col("mse", "SE", superTitle = "Mean"), pu_col("mlo", "Lower", superTitle = "Mean"), pu_col("mhi", "Upper", superTitle = "Mean"),
    pu_col("med", "Estimate", superTitle = "Median"), pu_col("medse", "SE", superTitle = "Median"), pu_col("medlo", "Lower", superTitle = "Median"), pu_col("medhi", "Upper", superTitle = "Median")), rows,
    c("Lower and Upper are 95% confidence limits", "Estimation of the mean is limited to the largest survival time if it is censored"))
  labs <- c(logrank = "Log Rank (Mantel-Cox)", breslow = "Breslow (Generalized Wilcoxon)", tarone = "Tarone-Ware")
  kinds <- intersect(names(labs), as.character(tests))
  if (k > 1 && length(kinds)) {
    rows <- lapply(kinds, function(kind) { r <- pu_logrank(t, ev, g, kind, st); list(labs[[kind]], r$chi, r$df, r$p) })
    items[[length(items) + 1]] <- pu_tbl("tests", "Overall Comparisons", list(
      pu_col("test", "", "text"), pu_col("chi", "χ²"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")), rows,
      c(sprintf("Test of equality of survival distributions for the different levels of %s", group),
        if (has_s) sprintf("Adjusted for (pooled over) the strata of %s", strata) else character(0)))
    if (isTRUE(pairwise) && k > 2) {
      pr <- utils::combn(k, 2)
      rows <- list()
      for (kind in kinds) for (j in seq_len(ncol(pr))) {
        sel <- g %in% lv[pr[, j]]
        r <- pu_logrank(t[sel], ev[sel], g[sel], kind, if (has_s) st[sel] else NULL)
        rows[[length(rows) + 1]] <- list(labs[[kind]], lv[pr[1, j]], lv[pr[2, j]], r$chi, r$p)
      }
      tb <- pu_tbl("pairwise", "Pairwise Comparisons", list(pu_col("test", "", "text"), pu_col("g1", "Group 1", "text"), pu_col("g2", "Group 2", "text"),
        pu_col("chi", "χ²"), pu_col("p", "p", "number", "zto,pvalue")), rows, "p values are not adjusted for multiple comparisons")
      tb$columns[[1]]$combineBelow <- TRUE
      items[[length(items) + 1]] <- tb
    }
  }
  if (isTRUE(table)) {
    rows <- list()
    for (i in seq_len(k)) {
      sm <- summary(fits[[i]])
      if (length(sm$time) > 200) next
      for (r in seq_along(sm$time)) rows[[length(rows) + 1]] <- list(lv[i], sm$time[r], sm$n.risk[r], sm$n.event[r], sm$surv[r], sm$std.err[r])
    }
    if (length(rows)) {
      tb <- pu_tbl("table", "Survival Table", list(pu_col("group", if (has_g) group else "", "text"), pu_col("time", "Time"), pu_col("risk", "N at Risk", "integer"),
        pu_col("ne", "N of Events", "integer"), pu_col("surv", "Cumulative Survival"), pu_col("se", "SE")), rows, "Only times at which an event occurred are listed")
      tb$columns[[1]]$combineBelow <- TRUE
      items[[length(items) + 1]] <- tb
    }
  }
  if (isTRUE(plot)) {
    gg <- asNamespace("ggplot2")
    curve <- do.call(rbind, lapply(seq_len(k), function(i) {
      f <- fits[[i]]
      data.frame(g = lv[i], time = c(0, f$time), surv = c(1, f$surv), lo = c(1, f$lower), hi = c(1, f$upper), cens = c(0, f$n.censor))
    }))
    curve$g <- factor(curve$g, levels = lv)
    img <- pu_plot("kmPlot", "Survival Function", 520, 380, function() {
      pl <- gg$ggplot(curve, gg$aes(x = time, y = surv, linetype = g))
      if (isTRUE(ciPlot)) pl <- pl + gg$geom_step(gg$aes(y = lo), colour = "grey60", linewidth = 0.3) + gg$geom_step(gg$aes(y = hi), colour = "grey60", linewidth = 0.3)
      pl <- pl + gg$geom_step(colour = "black", linewidth = 0.7)
      if (isTRUE(censorMarks)) pl <- pl + gg$geom_point(data = curve[curve$cens > 0, , drop = FALSE], shape = 3, size = 2, colour = "black")
      pl <- pl + gg$scale_y_continuous(limits = c(0, 1)) + gg$labs(x = pu_label(time), y = "累積存活機率", linetype = if (has_g) pu_label(group) else NULL) + pu_theme() +
        gg$theme(legend.key.width = grid::unit(32, "pt"))
      if (k == 1) pl <- pl + gg$theme(legend.position = "none")
      print(pl)
    })
    if (!is.null(img)) items[[length(items) + 1]] <- img
  }
  list(title = "Kaplan-Meier Survival Analysis", items = items, n = n)
}

# method："enter" 強迫進入；"forward" 向前（以分數檢定進入、概似比檢定移除）；"backward" 向後（概似比檢定移除）
# ref：類別共變數的參照組，"last"（SPSS 的預設）或 "first"
# tvars：與時間的交互作用（SPSS 的時間相依共變數 T_ * x）
pu_an_cox <- function(data, time, status, event = 1, covs = character(0), factors = character(0), strata = NULL, tvars = character(0),
                      method = "enter", pin = 0.05, pout = 0.10, ref = "last", ci = TRUE, ciWidth = 95, plot = FALSE) {
  covs <- as.character(covs); factors <- as.character(factors)
  tvars <- as.character(tvars)
  covs <- unique(c(covs, tvars))
  has_s <- !is.null(strata) && length(strata) == 1 && nzchar(strata) && !(strata %in% c(covs, factors))
  preds <- c(covs, factors)
  if (!length(preds)) stop("PU_NOPRED", call. = FALSE)
  sd <- pu_surv_data(data, time, status, event, c(preds, if (has_s) strata))
  d <- sd$d[, preds, drop = FALSE]
  safe <- stats::setNames(paste0("v", seq_along(preds)), preds)
  back <- stats::setNames(names(safe), unname(safe))
  names(d) <- unname(safe[names(d)])
  levs <- list()
  for (f in factors) {
    a <- pu_code_factor(d[[safe[[f]]]], ref, FALSE)
    d[[safe[[f]]]] <- a$f; levs[[safe[[f]]]] <- a$levels
  }
  d$.t <- sd$t; d$.e <- as.integer(sd$ev)
  if (has_s) d$.s <- droplevels(as.factor(sd$d[[strata]]))
  n <- nrow(d)
  # 每一項：公式片段與自由度
  terms <- unname(safe[preds])
  tdf <- vapply(preds, function(v) if (v %in% factors) length(levs[[safe[[v]]]]) - 1 else 1, 0)
  tlab <- preds
  for (v in tvars) { terms <- c(terms, sprintf("tt(%s)", safe[[v]])); tdf <- c(tdf, 1); tlab <- c(tlab, sprintf("T_ ✻ %s", v)) }
  nt <- length(terms)
  ttf <- function(x, t, ...) x * t
  fit <- function(S, init = NULL, iter = 20) {
    rhs <- c(terms[S], if (has_s) "survival::strata(.s)")
    fml <- stats::as.formula(sprintf("survival::Surv(.t, .e) ~ %s", if (length(rhs)) paste(rhs, collapse = " + ") else "1"))
    args <- list(formula = fml, data = d, ties = "breslow", control = survival::coxph.control(iter.max = iter))
    if (length(tvars)) args$tt <- ttf
    if (!is.null(init)) args$init <- init
    suppressWarnings(do.call(survival::coxph, args))
  }
  ll <- function(m) m$loglik[length(m$loglik)]
  steps <- list()
  S <- seq_len(nt)
  if (method %in% c("forward", "backward")) {
    if (pin > pout) stop("PU_STEPPIN", call. = FALSE)
    S <- if (method == "backward") seq_len(nt) else integer(0)
    cur <- fit(S)
    for (iter in seq_len(4 * nt + 10)) {
      changed <- FALSE
      if (method == "forward") {
        cand <- setdiff(seq_len(nt), S)
        if (length(cand)) {
          sc <- lapply(cand, function(j) {
            m1 <- tryCatch(fit(c(S, j), init = c(if (length(S)) stats::coef(cur) else numeric(0), rep(0, tdf[j])), iter = 0), error = function(e) NULL)
            if (is.null(m1) || !is.finite(m1$score)) return(c(NA_real_, Inf))
            c(m1$score, stats::pchisq(m1$score, tdf[j], lower.tail = FALSE))
          })
          ps <- vapply(sc, function(x) x[2], 0); j <- which.min(ps)
          if (ps[j] <= pin) {
            S <- c(S, cand[j]); cur <- fit(S); changed <- TRUE
            steps[[length(steps) + 1]] <- list(length(steps) + 1L, tlab[cand[j]], "", "Score", sc[[j]][1], as.integer(tdf[cand[j]]), ps[j], -2 * ll(cur))
          }
        }
      }
      if (method == "backward" || changed) {
        repeat {
          if (!length(S)) break
          lr <- lapply(S, function(j) { m0 <- fit(setdiff(S, j)); x <- 2 * (ll(cur) - ll(m0)); c(x, stats::pchisq(x, tdf[j], lower.tail = FALSE)) })
          ps <- vapply(lr, function(x) x[2], 0); j <- which.max(ps)
          if (ps[j] < pout) break
          rem <- S[j]; S <- S[-j]; cur <- fit(S); changed <- TRUE
          steps[[length(steps) + 1]] <- list(length(steps) + 1L, "", tlab[rem], "Likelihood ratio", lr[[j]][1], as.integer(tdf[rem]), ps[j], -2 * ll(cur))
        }
      }
      if (!changed) break
    }
    if (!length(S)) stop("PU_STEPNONE", call. = FALSE)
    S <- sort(S)
  }
  m <- fit(S)
  sm <- summary(m, conf.int = ciWidth / 100)
  items <- list()
  items[[1]] <- pu_tbl("cases", "Case Processing Summary", list(pu_col("k", "", "text"), pu_col("n", "N", "integer"), pu_col("pc", "Percent", "number", "pc")), list(
    list("Event", sum(sd$ev), sum(sd$ev) / n), list("Censored", sum(!sd$ev), sum(!sd$ev) / n), list("Total", n, 1)))
  if (method %in% c("forward", "backward")) {
    crit <- if (method == "forward") sprintf("Method: Forward stepwise (likelihood ratio). Probability for entry <= %s (score test), for removal >= %s (likelihood ratio test)", format(pin), format(pout))
            else sprintf("Method: Backward stepwise (likelihood ratio). Probability for removal >= %s", format(pout))
    items[[length(items) + 1]] <- pu_tbl("steps", "Variables Entered/Removed", list(pu_col("step", "Step", "integer"), pu_col("entered", "Variables Entered", "text"), pu_col("removed", "Variables Removed", "text"),
      pu_col("test", "Test", "text"), pu_col("chi", "χ²"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue"), pu_col("ll", "-2 Log Likelihood")),
      steps, c(crit, if (!length(steps)) "No variables were entered or removed" else character(0)))
  }
  om <- function(lab, x) list(lab, x[["test"]], as.integer(x[["df"]]), x[["pvalue"]])
  items[[length(items) + 1]] <- pu_tbl("omnibus", "Omnibus Tests of Model Coefficients", list(pu_col("test", "", "text"), pu_col("chi", "χ²"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")),
    list(om("Likelihood ratio test", sm$logtest), om("Wald test", sm$waldtest), om("Score test", sm$sctest)),
    c(sprintf("-2 Log Likelihood = %.3f", -2 * ll(m)), sprintf("Concordance = %.3f", sm$concordance[[1]]),
      if (has_s) sprintf("Stratified by %s: each stratum has its own baseline hazard", strata) else character(0)))
  co <- sm$coefficients; cf <- sm$conf.int
  label <- function(tn) {
    mt <- regmatches(tn, regexec("^tt\\((v[0-9]+)\\)$", tn))[[1]]
    if (length(mt) == 2) return(sprintf("T_ ✻ %s", back[[mt[2]]]))
    pu_coef_label(tn, back, levs)
  }
  cols <- list(pu_col("term", "Predictor", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"), pu_col("wald", "Wald"), pu_col("df", "df", "integer"),
               pu_col("p", "p", "number", "zto,pvalue"), pu_col("hr", "Hazard ratio"))
  if (isTRUE(ci)) cols <- c(cols, pu_ci_cols(ciWidth))
  items[[length(items) + 1]] <- pu_tbl("coef", "Model Coefficients", cols, lapply(seq_len(nrow(co)), function(i) {
    row <- list(label(rownames(co)[i]), co[i, "coef"], co[i, "se(coef)"], co[i, "z"]^2, 1L, co[i, "Pr(>|z|)"], co[i, "exp(coef)"])
    if (isTRUE(ci)) row <- c(row, list(cf[i, 3], cf[i, 4]))
    row
  }), c("Ties handled by the Breslow method", if (isTRUE(ci)) "Confidence interval is for the hazard ratio" else character(0),
        if (any(factors %in% preds[S[S <= length(preds)]])) sprintf("Categorical predictors are compared with their %s level (reference)", if (identical(ref, "first")) "first" else "last") else character(0),
        if (length(tvars)) "T_ is the survival time: a T_ ✻ x term lets the effect of x change with time" else character(0)))
  if (isTRUE(plot) && !length(tvars)) {
    gg <- asNamespace("ggplot2")
    sf <- survival::survfit(m)
    if (is.null(sf$strata)) curve <- data.frame(g = "1", time = c(0, sf$time), surv = c(1, sf$surv))
    else {
      sn <- rep(sub("^\\.s=", "", names(sf$strata)), sf$strata)
      curve <- do.call(rbind, lapply(unique(sn), function(l) data.frame(g = l, time = c(0, sf$time[sn == l]), surv = c(1, sf$surv[sn == l]))))
    }
    curve$g <- factor(curve$g, levels = unique(curve$g))
    img <- pu_plot("coxPlot", "Survival Function at Mean of Covariates", 520, 380, function() {
      pl <- gg$ggplot(curve, gg$aes(x = time, y = surv, linetype = g)) + gg$geom_step(colour = "black", linewidth = 0.7) +
        gg$scale_y_continuous(limits = c(0, 1)) + gg$labs(x = pu_label(time), y = "累積存活機率", linetype = if (has_s) pu_label(strata) else NULL) + pu_theme() +
        gg$theme(legend.key.width = grid::unit(32, "pt"))
      if (nlevels(curve$g) == 1) pl <- pl + gg$theme(legend.position = "none")
      print(pl)
    })
    if (!is.null(img)) items[[length(items) + 1]] <- img
  }
  list(title = "Cox Regression", items = items, n = n)
}

# McNemar 精確檢定：以二項分配計算不一致的兩格（SPSS 交叉表的 McNemar 檢定即為此法）
pu_an_mcnemar_exact <- function(data, rows, cols) {
  ok <- !is.na(data[[rows]]) & !is.na(data[[cols]])
  a <- data[[rows]][ok]; b <- data[[cols]][ok]
  lv <- union(levels(droplevels(a)), levels(droplevels(b)))
  if (length(lv) != 2) return(list(title = "", items = list()))
  tab <- table(factor(as.character(a), levels = lv), factor(as.character(b), levels = lv))
  n12 <- tab[1, 2]; n21 <- tab[2, 1]
  p <- if (n12 + n21 == 0) 1 else stats::binom.test(n12, n12 + n21, 0.5)$p.value
  list(title = "", items = list(pu_tbl("mcnemarExact", "McNemar Exact Test", list(
    pu_col("b", sprintf("%s → %s", lv[1], lv[2]), "integer", superTitle = "Discordant pairs"), pu_col("c", sprintf("%s → %s", lv[2], lv[1]), "integer", superTitle = "Discordant pairs"),
    pu_col("n", "N", "integer"), pu_col("p", "Exact p (2-sided)", "number", "zto,pvalue")),
    list(list(as.integer(n12), as.integer(n21), as.integer(sum(tab)), p)), "Binomial distribution used")))
}

# ---- 資料管理：聚合、重新架構（回傳新的變數；由前端寫回資料集） ----

pu_out_var <- function(name, values, label = "", type = NULL, valueLabels = list()) {
  if (is.null(type)) type <- if (is.numeric(values)) "numeric" else "text"
  list(name = name, type = type, label = label, measure = NULL, valueLabels = valueLabels, missing = list(), values = I(values))
}

pu_raw <- function(name) {
  v <- .pu$meta[[name]]
  if (is.null(v) || is.null(.pu$raw[[v$id]])) stop(sprintf("PU_NOVAR:%s", name), call. = FALSE)
  x <- .pu$raw[[v$id]]
  if (identical(v$type, "numeric")) { x <- as.numeric(x); x[is.nan(x)] <- NA } else { x <- as.character(x); x[!is.na(x) & trimws(x) == ""] <- NA }
  x
}

pu_filter_rows <- function() {
  n <- pu_nrow(); rows <- seq_len(n)
  if (!is.null(.pu$filter) && length(.pu$filter) == n) { keep <- .pu$filter; keep[is.na(keep)] <- FALSE; rows <- rows[keep] }
  rows
}

# 依多個欄位分組：回傳每一列的組別編號（依各欄位值由小到大排序，遺漏值排最後）與各組第一列
pu_group_index <- function(cols) {
  if (!length(cols)) return(list(id = rep(1L, 0), first = integer(0), n = 0L))
  key <- do.call(paste, c(lapply(cols, function(x) ifelse(is.na(x), "\001NA", as.character(x))), sep = "\r"))
  ord <- do.call(order, c(cols, list(na.last = TRUE)))
  u <- unique(key[ord])
  id <- match(key, u)
  list(id = id, first = as.integer(tapply(seq_along(key), id, min)), n = length(u))
}

pu_op_aggregate <- function(o) {
  by <- as.character(unlist(o$by))
  rows <- pu_filter_rows()
  n_all <- pu_nrow()
  if (!length(rows)) stop("No observations remain", call. = FALSE)
  # 加權觀察值：與 SPSS 相同，統計量以加權值計算；加權值遺漏、為零或負數的觀察值不納入
  wt <- rep(1, length(rows)); weighted <- !is.null(.pu$weight)
  if (weighted) {
    wt <- pu_column(.pu$weight, "numeric")[rows]
    okw <- !is.na(wt) & wt > 0
    rows <- rows[okw]; wt <- wt[okw]
    if (!length(rows)) stop("No observations remain", call. = FALSE)
  }
  bycols <- lapply(by, function(nm) pu_raw(nm)[rows])
  gi <- if (length(by)) pu_group_index(bycols) else list(id = rep(1L, length(rows)), first = 1L, n = 1L)
  wmedian <- function(x, w) {
    o <- order(x); x <- x[o]; cw <- cumsum(w[o]); half <- sum(w) / 2
    i <- which(cw >= half - 1e-9)[1]
    if (abs(cw[i] - half) < 1e-9 && i < length(x)) (x[i] + x[i + 1]) / 2 else x[i]
  }
  fns <- list(
    mean = function(x, w) if (length(x)) sum(w * x) / sum(w) else NA_real_, sum = function(x, w) if (length(x)) sum(w * x) else NA_real_,
    sd = function(x, w) if (length(x) && sum(w) > 1) sqrt(sum(w * (x - sum(w * x) / sum(w))^2) / (sum(w) - 1)) else NA_real_,
    median = function(x, w) if (length(x)) wmedian(x, w) else NA_real_,
    min = function(x, w) if (length(x)) min(x) else NA_real_, max = function(x, w) if (length(x)) max(x) else NA_real_)
  out <- list()
  expand <- identical(o$mode, "add")
  put <- function(name, vals, label, type = NULL) {
    if (expand) { full <- if (is.numeric(vals)) rep(NA_real_, n_all) else rep(NA_character_, n_all); full[rows] <- vals[gi$id]; vals <- full }
    out[[length(out) + 1]] <<- pu_out_var(name, vals, label, type)
  }
  if (!expand) for (j in seq_along(by)) out[[length(out) + 1]] <- pu_out_var(by[j], bycols[[j]][gi$first], "", .pu$meta[[by[j]]]$type)
  FN_LABEL <- c(mean = "平均數", sum = "總和", sd = "標準差", median = "中位數", min = "最小值", max = "最大值", n = "有效個數", nmiss = "遺漏個數", first = "第一個值", last = "最後一個值")
  for (a in o$aggs) {
    fn <- a$fn
    if (fn %in% c("first", "last")) {
      x <- pu_raw(a$src)[rows]
      vals <- unlist(lapply(seq_len(gi$n), function(g) { v <- x[gi$id == g]; v <- v[!is.na(v)]; if (!length(v)) NA else if (fn == "first") v[1] else v[length(v)] }))
      put(a$name, vals, sprintf("%s 的%s", a$src, FN_LABEL[[fn]]), .pu$meta[[a$src]]$type)
    } else {
      x <- pu_column(a$src, "numeric")[rows]
      vals <- vapply(seq_len(gi$n), function(g) {
        v <- x[gi$id == g]; w <- wt[gi$id == g]
        if (fn == "n") return(as.numeric(sum(w[!is.na(v)])))
        if (fn == "nmiss") return(as.numeric(sum(w[is.na(v)])))
        as.numeric(fns[[fn]](v[!is.na(v)], w[!is.na(v)]))
      }, numeric(1))
      put(a$name, vals, sprintf("%s 的%s", a$src, FN_LABEL[[fn]]))
    }
  }
  if (!is.null(o$count) && nzchar(o$count)) put(o$count, as.numeric(tapply(wt, factor(gi$id, levels = seq_len(gi$n)), sum)), if (weighted) "觀察值個數（加權）" else "觀察值個數")
  list(n = if (expand) n_all else gi$n, vars = out, weighted = weighted)
}

# 寬轉長（SPSS VARSTOCASES）：把多個變數疊成一個變數，另加一個索引變數。
# o$stacks：list(list(name, vars))，可同時建立多個目標變數（每一組的變數個數必須相同）；
# 舊格式 o$stack + o$valueName 等同只有一組。
pu_op_tolong <- function(o) {
  keep <- as.character(unlist(o$keep))
  stacks <- o$stacks
  if (is.null(stacks) || !length(stacks)) stacks <- list(list(name = o$valueName, vars = o$stack))
  sv <- lapply(stacks, function(g) as.character(unlist(g$vars)))
  k <- length(sv[[1]])
  if (k < 2) stop("PU_RESHAPEFEW", call. = FALSE)
  if (any(vapply(sv, length, 0L) != k)) stop("PU_RESHAPEUNEQ", call. = FALSE)
  rows <- pu_filter_rows()
  n <- length(rows)
  vals <- lapply(sv, function(stack) {
    cols <- lapply(stack, function(nm) pu_raw(nm)[rows])
    num <- all(vapply(cols, is.numeric, logical(1)))
    if (!num) cols <- lapply(cols, as.character)
    val <- as.vector(t(do.call(cbind, cols)))
    if (num) as.numeric(val) else val
  })
  idx <- rep(seq_len(k), times = n)
  src <- rep(seq_len(n), each = k)
  # 捨棄遺漏值：所有目標變數都是遺漏值的列才捨棄（與 SPSS 的 NULL=DROP 相同）
  sel <- if (isTRUE(o$dropMissing)) !Reduce("&", lapply(vals, is.na)) else rep(TRUE, length(idx))
  out <- lapply(keep, function(nm) pu_out_var(nm, pu_raw(nm)[rows][src][sel], "", .pu$meta[[nm]]$type))
  out[[length(out) + 1]] <- pu_out_var(o$indexName, as.numeric(idx[sel]), "", "numeric",
    lapply(seq_len(k), function(i) list(value = i, label = paste(vapply(sv, function(x) x[i], ""), collapse = "／"))))
  for (j in seq_along(sv)) out[[length(out) + 1]] <- pu_out_var(stacks[[j]]$name, vals[[j]][sel])
  list(n = sum(sel), vars = out)
}

# 轉置（SPSS FLIP）：變數變成觀察值、觀察值變成變數。文字變數的值變成遺漏值。
pu_op_transpose <- function(o) {
  vars <- as.character(unlist(o$vars))
  rows <- pu_filter_rows()
  n <- length(rows)
  if (!n || !length(vars)) stop("No observations remain", call. = FALSE)
  if (n > 1000) stop("PU_TRANSBIG", call. = FALSE)
  M <- vapply(vars, function(nm) { x <- pu_raw(nm)[rows]; if (is.numeric(x)) x else rep(NA_real_, n) }, numeric(n))
  M <- matrix(M, nrow = n)
  nm_var <- if (!is.null(o$names) && nzchar(o$names)) o$names else NULL
  if (is.null(nm_var)) newn <- sprintf("var%03d", seq_len(n))
  else {
    raw <- pu_raw(nm_var)[rows]
    lab <- if (is.numeric(raw)) ifelse(is.na(raw), NA, paste0("V", format(raw, trim = TRUE, scientific = FALSE, drop0trailing = TRUE))) else as.character(raw)
    lab <- gsub("[^[:alnum:]_.]+", "_", lab)
    lab[is.na(lab) | !nzchar(lab)] <- "var"
    lab <- ifelse(grepl("^[0-9.]", lab), paste0("V", lab), lab)
    newn <- make.unique(lab, sep = "_")
  }
  out <- list(pu_out_var("CASE_LBL", vars, "原本的變數名稱", "text"))
  for (i in seq_len(n)) out[[length(out) + 1]] <- pu_out_var(newn[i], as.numeric(M[i, ]), "", "numeric")
  list(n = length(vars), vars = out)
}

# 長轉寬（SPSS CASESTOVARS）：每個識別變數的組合變成一列，索引變數的每個值各變成一個變數
pu_op_towide <- function(o) {
  id <- as.character(unlist(o$id)); values <- as.character(unlist(o$values)); keep <- as.character(unlist(o$keep))
  rows <- pu_filter_rows()
  if (!length(rows)) stop("No observations remain", call. = FALSE)
  idcols <- lapply(id, function(nm) pu_raw(nm)[rows])
  gi <- pu_group_index(idcols)
  ix <- pu_raw(o$index)[rows]
  if (any(is.na(ix))) stop("PU_WIDENAINDEX", call. = FALSE)
  lv <- sort(unique(ix))
  if (length(lv) > 100) stop("PU_WIDEMANY", call. = FALSE)
  pos <- match(ix, lv)
  cell <- (pos - 1L) * gi$n + gi$id
  if (anyDuplicated(cell)) stop("PU_WIDEDUP", call. = FALSE)
  fmt <- function(v) if (is.numeric(v)) format(v, trim = TRUE, scientific = FALSE, drop0trailing = TRUE) else gsub("[^[:alnum:]_.]+", "_", as.character(v))
  vl <- .pu$meta[[o$index]]$valueLabels
  lab_of <- function(v) { for (l in vl) if (identical(as.character(l$value), as.character(v)) && nzchar(l$label)) return(l$label); as.character(v) }
  out <- lapply(seq_along(id), function(j) pu_out_var(id[j], idcols[[j]][gi$first], "", .pu$meta[[id[j]]]$type))
  for (nm in keep) out[[length(out) + 1]] <- pu_out_var(nm, pu_raw(nm)[rows][gi$first], "", .pu$meta[[nm]]$type)
  for (nm in values) {
    x <- pu_raw(nm)[rows]
    for (j in seq_along(lv)) {
      w <- if (is.numeric(x)) rep(NA_real_, gi$n) else rep(NA_character_, gi$n)
      s <- pos == j
      w[gi$id[s]] <- x[s]
      out[[length(out) + 1]] <- pu_out_var(paste0(nm, ".", fmt(lv[j])), w, sprintf("%s（%s = %s）", nm, o$index, lab_of(lv[j])), .pu$meta[[nm]]$type)
    }
  }
  list(n = gi$n, vars = out)
}

pu_data_op <- function(json) {
  o <- jsonlite::fromJSON(json, simplifyVector = FALSE)
  out <- tryCatch({
    r <- switch(o$op, aggregate = pu_op_aggregate(o), tolong = pu_op_tolong(o), towide = pu_op_towide(o), transpose = pu_op_transpose(o), stop("PU_BADOP", call. = FALSE))
    list(ok = TRUE, n = r$n, vars = r$vars, weighted = isTRUE(r$weighted))
  }, error = function(e) list(ok = FALSE, error = conditionMessage(e)))
  pu_json(out)
}
