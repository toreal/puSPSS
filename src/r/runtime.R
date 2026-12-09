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

pu_theme <- function() {
  ggplot2::theme_classic(base_size = 13) +
    ggplot2::theme(
      plot.title = ggplot2::element_text(hjust = 0.5, face = "bold", size = 14),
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
  gg <- asNamespace("ggplot2")
  after_stat <- gg$after_stat
  FILL <- "grey72"; LINE <- "grey15"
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
          gg$coord_polar(theta = "y", direction = -1) + gg$scale_fill_grey(start = 0.25, end = 0.9, name = pu_label(sp$x))
        xlab <- NULL; ylab <- NULL
      } else if (kind == "barx") {
        pos <- if (is.null(sp$position) || !has_g) "dodge" else sp$position
        if (has_g) {
          p <- gg$ggplot(s, gg$aes(x = x, y = val, fill = g)) +
            gg$geom_col(position = if (pos == "dodge") gg$position_dodge(width = 0.8) else pos, colour = LINE, linewidth = 0.3, width = if (pos == "dodge") 0.75 else 0.7) +
            gg$scale_fill_grey(start = 0.3, end = 0.9, name = pu_label(sp$group))
          if (pos == "fill") ylab <- "比例"
        } else {
          p <- gg$ggplot(s, gg$aes(x = x, y = val)) + gg$geom_col(fill = FILL, colour = LINE, linewidth = 0.3, width = 0.7)
        }
        if (pos == "dodge" && any(!is.na(s$lo))) {
          p <- p + gg$geom_errorbar(gg$aes(ymin = lo, ymax = hi, group = if (has_g) g else 1), position = gg$position_dodge(width = 0.8), width = 0.18, colour = "black")
        }
      } else {
        if (kind == "area") {
          p <- if (has_g) gg$ggplot(s, gg$aes(x = x, y = val, group = g, fill = g)) + gg$geom_area(position = "stack", colour = LINE, linewidth = 0.3) + gg$scale_fill_grey(start = 0.3, end = 0.9, name = pu_label(sp$group))
               else gg$ggplot(s, gg$aes(x = x, y = val, group = 1)) + gg$geom_area(fill = FILL, colour = LINE, linewidth = 0.4)
        } else if (has_g) {
          p <- gg$ggplot(s, gg$aes(x = x, y = val, group = g, linetype = g, shape = g)) + gg$geom_line(colour = LINE, linewidth = 0.6) +
            gg$geom_point(size = 2.6, colour = "black", fill = "white") + gg$scale_shape_manual(values = rep(SHAPES, length.out = ng)) +
            gg$labs(linetype = pu_label(sp$group), shape = pu_label(sp$group)) + gg$theme(legend.key.width = grid::unit(30, "pt"))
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
        ylab <- "百分比 (%)"
      } else {
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]])) +
          gg$geom_bar(fill = FILL, colour = LINE, linewidth = 0.3, width = 0.7)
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
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]], y = .data[[col(sp$y)]], shape = .data[[col(sp$group)]], linetype = .data[[col(sp$group)]])) +
          gg$geom_point(size = 2, colour = LINE) + gg$scale_shape_manual(values = rep(SHAPES, length.out = ngs)) +
          gg$labs(shape = pu_label(sp$group), linetype = pu_label(sp$group)) + gg$theme(legend.key.width = grid::unit(30, "pt"))
      } else {
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]], y = .data[[col(sp$y)]])) + gg$geom_point(shape = 1, size = 2, colour = LINE)
      }
      if (isTRUE(sp$regline)) p <- p + gg$geom_smooth(method = "lm", formula = y ~ x, se = FALSE, colour = "black", linewidth = 0.8)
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
    p <- p + gg$labs(x = xlab, y = ylab, title = if (has("title")) sp$title else NULL) + pu_theme() + th
    if (kind == "pie") p <- p + gg$theme(axis.line = gg$element_blank(), axis.text = gg$element_blank(), axis.ticks = gg$element_blank(), legend.position = "right")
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

pu_an_hclust <- function(data, vars, method = "average", measure = "seuclid", k = 3, standardize = FALSE, schedule = TRUE, scheduleAll = FALSE, means = TRUE, dendPlot = TRUE) {
  k <- as.integer(k)
  rows_in <- .pu$cur_rows
  m <- pu_cluster_matrix(data, vars, standardize)
  xs <- m$x
  n <- nrow(xs)
  if (n <= k || n < 3) stop("PU_CLUSTFEW", call. = FALSE)
  if (n > 5000) stop("PU_CLUSTBIG", call. = FALSE)
  # 觀察值編號採資料檢視的列號
  case <- if (length(rows_in) == nrow(data)) rows_in[m$ok] else seq_len(n)
  hm <- switch(method, average = "average", single = "single", complete = "complete", centroid = "centroid", median = "median", ward = "ward.D",
               stop("PU_BADMETHOD", call. = FALSE))
  # 距離量數；預設為歐氏距離平方（SPSS 階層集群的預設）
  dm <- switch(measure, seuclid = stats::dist(xs)^2, euclid = stats::dist(xs), block = stats::dist(xs, method = "manhattan"),
               chebychev = stats::dist(xs, method = "maximum"), stop("PU_BADMETHOD", call. = FALSE))
  mlabel <- c(seuclid = "歐氏距離平方", euclid = "歐氏距離", block = "城市街區距離", chebychev = "Chebychev 距離")[[measure]]
  hc <- stats::hclust(dm, method = hm)
  # Ward 法的係數為累積的組內誤差平方和（與 SPSS 相同）；其餘方法為合併時的距離
  coef <- if (method == "ward") cumsum(hc$height) / 2 else hc$height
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
      if (brief) sprintf("Only the last 30 of %d stages are shown", nm) else character(0),
      if (isTRUE(standardize)) "Variables were standardized (z scores) before clustering" else character(0)
    ))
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

pu_an_posthoc <- function(data, deps, group, methods, ciWidth = 95) {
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

pu_an_stepreg <- function(data, dep, covs, method = "stepwise", pin = 0.05, pout = 0.10, excluded = TRUE, ci = FALSE, ciWidth = 95, collin = FALSE) {
  covs <- as.character(covs)
  d <- data[, c(dep, covs), drop = FALSE]
  d <- d[stats::complete.cases(d), , drop = FALSE]
  n <- nrow(d); p <- length(covs)
  if (n < 3) stop("too few observations", call. = FALSE)
  if (pin > pout) stop("PU_STEPPIN", call. = FALSE)
  y <- as.numeric(d[[dep]]); X <- as.matrix(d[, covs, drop = FALSE]); storage.mode(X) <- "double"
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
  S <- integer(0); models <- list()
  add_model <- function(S, entered, removed) models[[length(models) + 1]] <<- list(f = fit(S), entered = entered, removed = removed)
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
        if (!length(S)) break
        ps <- fit(S)$p[-1]; j <- which.max(ps)
        if (ps[j] < pout) break
        rem <- S[j]; S <- S[-j]
        add_model(S, character(0), covs[rem]); changed <- TRUE
      }
    }
    if (!changed) break
  }
  if (!length(models)) stop("PU_STEPNONE", call. = FALSE)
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
    c(sprintf("Dependent variable: %s", dep), crit))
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

pu_an_discrim <- function(data, group, vars, means = TRUE, univ = TRUE, unstd = FALSE, structure = TRUE, classify = TRUE, prior = "equal", plot = FALSE) {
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

pu_an_mixed <- function(data, dep, cluster, covs = character(0), factors = character(0), slopes = character(0), reml = TRUE, ci = FALSE, ciWidth = 95, icc = TRUE) {
  covs <- as.character(covs); factors <- as.character(factors); slopes <- intersect(as.character(slopes), covs)
  used <- c(dep, cluster, covs, factors)
  d <- data[stats::complete.cases(data[, used, drop = FALSE]), used, drop = FALSE]
  n <- nrow(d)
  safe <- stats::setNames(paste0("v", seq_along(used)), used)
  names(d) <- unname(safe[names(d)])
  d[[safe[[cluster]]]] <- droplevels(as.factor(d[[safe[[cluster]]]]))
  for (f in factors) {
    d[[safe[[f]]]] <- droplevels(d[[safe[[f]]]])
    if (nlevels(d[[safe[[f]]]]) < 2) stop("must have 2 or more levels", call. = FALSE)
    # 與 SPSS、jamovi 相同：以偏差對比（各組相對於總平均）估計，Type III 檢定才有意義
    stats::contrasts(d[[safe[[f]]]]) <- stats::contr.sum(nlevels(d[[safe[[f]]]])) 
  }
  ngrp <- nlevels(d[[safe[[cluster]]]])
  if (ngrp < 2 || ngrp >= n) stop("PU_MIXEDGROUPS", call. = FALSE)
  fixed <- unname(safe[c(covs, factors)])
  rand <- sprintf("(1%s | %s)", if (length(slopes)) paste0(" + ", paste(unname(safe[slopes]), collapse = " + ")) else "", safe[[cluster]])
  fml <- stats::as.formula(sprintf("%s ~ %s + %s", safe[[dep]], if (length(fixed)) paste(fixed, collapse = " + ") else "1", rand))
  m <- lmerTest::lmer(fml, data = d, REML = isTRUE(reml))
  back <- stats::setNames(names(safe), unname(safe))
  term_label <- function(tn) {
    if (tn == "(Intercept)") return("Intercept")
    if (tn %in% names(back)) return(back[[tn]])
    for (f in factors) {
      sf <- safe[[f]]
      if (startsWith(tn, sf) && nchar(tn) > nchar(sf)) {
        i <- suppressWarnings(as.integer(substring(tn, nchar(sf) + 1)))
        lvf <- levels(d[[sf]])
        if (!is.na(i) && i >= 1 && i <= length(lvf)) return(sprintf("%s: %s – (mean)", f, lvf[i]))
      }
    }
    if (tn %in% names(back)) back[[tn]] else tn
  }
  items <- list()
  ll <- as.numeric(stats::logLik(m))
  items[[1]] <- pu_tbl("info", "Model Info", list(pu_col("k", "", "text"), pu_col("v", "", "text")), list(
    list("Estimation", if (isTRUE(reml)) "Restricted maximum likelihood (REML)" else "Maximum likelihood (ML)"),
    list("Number of observations", format(n)),
    list(sprintf("Number of groups (%s)", cluster), format(ngrp)),
    list("-2 Log Likelihood", formatC(-2 * ll, digits = 3, format = "f")),
    list("AIC", formatC(stats::AIC(m), digits = 3, format = "f")),
    list("BIC", formatC(stats::BIC(m), digits = 3, format = "f"))))
  if (length(fixed)) {
    an <- as.data.frame(stats::anova(m, type = 3, ddf = "Satterthwaite"))
    items[[length(items) + 1]] <- pu_tbl("anova", "Fixed Effects Omnibus Tests", list(
      pu_col("term", "", "text"), pu_col("F", "F"), pu_col("df1", "Num df", "integer"), pu_col("df2", "Den df"), pu_col("p", "p", "number", "zto,pvalue")),
      lapply(seq_len(nrow(an)), function(i) list(back[[rownames(an)[i]]], an[i, "F value"], an[i, "NumDF"], an[i, "DenDF"], an[i, "Pr(>F)"])),
      "Satterthwaite method for degrees of freedom")
  }
  co <- as.data.frame(stats::coef(summary(m)))
  alpha <- 1 - ciWidth / 100
  cols <- list(pu_col("term", "", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"), pu_col("df", "df"), pu_col("t", "t"), pu_col("p", "p", "number", "zto,pvalue"))
  if (isTRUE(ci)) cols <- c(cols[1:3], pu_ci_cols(ciWidth), cols[4:6])
  items[[length(items) + 1]] <- pu_tbl("fixed", "Fixed Effects Parameter Estimates", cols, lapply(seq_len(nrow(co)), function(i) {
    b <- co[i, "Estimate"]; se <- co[i, "Std. Error"]; df <- co[i, "df"]
    row <- list(term_label(rownames(co)[i]), b, se)
    if (isTRUE(ci)) { h <- stats::qt(1 - alpha / 2, df) * se; row <- c(row, list(b - h, b + h)) }
    c(row, list(df, co[i, "t value"], co[i, "Pr(>|t|)"]))
  }), if (length(factors)) "Categorical predictors use deviation contrasts (each level vs. the grand mean); the last level is omitted" else character(0))
  vc <- as.data.frame(lme4::VarCorr(m))
  vc <- vc[is.na(vc$var2), , drop = FALSE]
  rows <- lapply(seq_len(nrow(vc)), function(i) {
    isres <- vc$grp[i] == "Residual"
    list(if (isres) "Residual" else cluster, if (isres) "" else term_label(vc$var1[i]), vc$vcov[i], vc$sdcor[i])
  })
  notes <- character(0)
  if (isTRUE(icc) && !length(slopes)) {
    v0 <- vc$vcov[vc$grp != "Residual"][1]; ve <- vc$vcov[vc$grp == "Residual"][1]
    notes <- sprintf("ICC = %.3f", v0 / (v0 + ve))
  }
  if (lme4::isSingular(m)) notes <- c(notes, "The model fit is singular: a random-effect variance is estimated as zero")
  items[[length(items) + 1]] <- pu_tbl("random", "Random Components", list(
    pu_col("grp", "Groups", "text"), pu_col("name", "Name", "text"), pu_col("var", "Variance"), pu_col("sd", "SD")), rows, notes)
  list(title = "Linear Mixed Model", items = items, n = n)
}

# ---- 存活分析：Kaplan-Meier 與 Cox 迴歸（survival 套件） ----

pu_surv_data <- function(data, time, status, event, extra = character(0)) {
  used <- c(time, status, extra)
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

# 加權對數等級檢定：weight = 1（Log Rank）、n（Breslow）、sqrt(n)（Tarone-Ware）
pu_logrank <- function(t, ev, g, kind) {
  k <- nlevels(g); gi <- as.integer(g)
  U <- numeric(k); V <- matrix(0, k, k)
  for (tt in sort(unique(t[ev]))) {
    risk <- t >= tt
    nj <- tabulate(gi[risk], k); nt <- sum(nj)
    dj <- tabulate(gi[ev & t == tt], k); dt <- sum(dj)
    w <- switch(kind, breslow = nt, tarone = sqrt(nt), 1)
    U <- U + w * (dj - nj * dt / nt)
    if (nt > 1) V <- V + w^2 * dt * (nt - dt) / (nt - 1) * (diag(nj / nt, k) - outer(nj, nj) / nt^2)
  }
  i <- seq_len(k - 1)
  chi <- as.numeric(t(U[i]) %*% solve(V[i, i, drop = FALSE], U[i]))
  list(chi = chi, df = k - 1, p = stats::pchisq(chi, k - 1, lower.tail = FALSE))
}

pu_an_km <- function(data, time, status, event = 1, group = NULL, tests = c("logrank"), table = FALSE, plot = TRUE, ciPlot = FALSE, censorMarks = TRUE) {
  has_g <- !is.null(group) && length(group) == 1 && nzchar(group)
  sd <- pu_surv_data(data, time, status, event, if (has_g) group else character(0))
  t <- sd$t; ev <- sd$ev
  g <- if (has_g) droplevels(sd$d[[group]]) else factor(rep("Overall", length(t)))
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
  ms <- function(lab, fit) {
    tb <- summary(fit, rmean = "individual")$table
    list(lab, tb[["rmean"]], tb[["se(rmean)"]], tb[["rmean"]] - stats::qnorm(0.975) * tb[["se(rmean)"]], tb[["rmean"]] + stats::qnorm(0.975) * tb[["se(rmean)"]],
         tb[["median"]], tb[["0.95LCL"]], tb[["0.95UCL"]])
  }
  rows <- lapply(seq_len(k), function(i) ms(lv[i], fits[[i]]))
  if (k > 1) rows[[k + 1]] <- ms("Overall", all_fit)
  items[[2]] <- pu_tbl("means", "Means and Medians for Survival Time", list(
    pu_col("group", if (has_g) group else "", "text"),
    pu_col("mean", "Estimate", superTitle = "Mean"), pu_col("mse", "SE", superTitle = "Mean"), pu_col("mlo", "Lower", superTitle = "Mean"), pu_col("mhi", "Upper", superTitle = "Mean"),
    pu_col("med", "Estimate", superTitle = "Median"), pu_col("medlo", "Lower", superTitle = "Median"), pu_col("medhi", "Upper", superTitle = "Median")), rows,
    c("Lower and Upper are 95% confidence limits", "Estimation of the mean is limited to the largest survival time if it is censored"))
  if (k > 1 && length(tests)) {
    labs <- c(logrank = "Log Rank (Mantel-Cox)", breslow = "Breslow (Generalized Wilcoxon)", tarone = "Tarone-Ware")
    rows <- lapply(intersect(names(labs), as.character(tests)), function(kind) { r <- pu_logrank(t, ev, g, kind); list(labs[[kind]], r$chi, r$df, r$p) })
    if (length(rows)) items[[length(items) + 1]] <- pu_tbl("tests", "Overall Comparisons", list(
      pu_col("test", "", "text"), pu_col("chi", "χ²"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")), rows,
      sprintf("Test of equality of survival distributions for the different levels of %s", group))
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

pu_an_cox <- function(data, time, status, event = 1, covs = character(0), factors = character(0), ci = TRUE, ciWidth = 95) {
  covs <- as.character(covs); factors <- as.character(factors)
  preds <- c(covs, factors)
  sd <- pu_surv_data(data, time, status, event, preds)
  d <- sd$d[, preds, drop = FALSE]
  safe <- stats::setNames(paste0("v", seq_along(preds)), preds)
  names(d) <- unname(safe[names(d)])
  for (f in factors) {
    d[[safe[[f]]]] <- droplevels(d[[safe[[f]]]])
    if (nlevels(d[[safe[[f]]]]) < 2) stop("must have 2 or more levels", call. = FALSE)
  }
  d$.t <- sd$t; d$.e <- as.integer(sd$ev)
  m <- survival::coxph(stats::as.formula(sprintf("survival::Surv(.t, .e) ~ %s", paste(unname(safe), collapse = " + "))), data = d, ties = "breslow")
  sm <- summary(m, conf.int = ciWidth / 100)
  n <- nrow(d)
  items <- list()
  items[[1]] <- pu_tbl("cases", "Case Processing Summary", list(pu_col("k", "", "text"), pu_col("n", "N", "integer"), pu_col("pc", "Percent", "number", "pc")), list(
    list("Event", sum(sd$ev), sum(sd$ev) / n), list("Censored", sum(!sd$ev), sum(!sd$ev) / n), list("Total", n, 1)))
  om <- function(lab, x) list(lab, x[["test"]], as.integer(x[["df"]]), x[["pvalue"]])
  items[[2]] <- pu_tbl("omnibus", "Omnibus Tests of Model Coefficients", list(pu_col("test", "", "text"), pu_col("chi", "χ²"), pu_col("df", "df", "integer"), pu_col("p", "p", "number", "zto,pvalue")),
    list(om("Likelihood ratio test", sm$logtest), om("Wald test", sm$waldtest), om("Score test", sm$sctest)),
    c(sprintf("-2 Log Likelihood = %.3f", -2 * m$loglik[2]), sprintf("Concordance = %.3f", sm$concordance[[1]])))
  co <- sm$coefficients; cf <- sm$conf.int
  label <- function(tn) {
    if (tn %in% safe) return(names(safe)[match(tn, safe)])
    for (f in factors) {
      sf <- safe[[f]]
      if (startsWith(tn, sf) && nchar(tn) > nchar(sf)) return(sprintf("%s: %s – %s", f, substring(tn, nchar(sf) + 1), levels(d[[sf]])[1]))
    }
    names(safe)[match(tn, safe)]
  }
  cols <- list(pu_col("term", "Predictor", "text"), pu_col("b", "Estimate"), pu_col("se", "SE"), pu_col("wald", "Wald"), pu_col("df", "df", "integer"),
               pu_col("p", "p", "number", "zto,pvalue"), pu_col("hr", "Hazard ratio"))
  if (isTRUE(ci)) cols <- c(cols, pu_ci_cols(ciWidth))
  items[[3]] <- pu_tbl("coef", "Model Coefficients", cols, lapply(seq_len(nrow(co)), function(i) {
    row <- list(label(rownames(co)[i]), co[i, "coef"], co[i, "se(coef)"], co[i, "z"]^2, 1L, co[i, "Pr(>|z|)"], co[i, "exp(coef)"])
    if (isTRUE(ci)) row <- c(row, list(cf[i, 3], cf[i, 4]))
    row
  }), c("Ties handled by the Breslow method", if (isTRUE(ci)) "Confidence interval is for the hazard ratio" else character(0),
        if (length(factors)) "Categorical predictors are compared with their first level (reference)" else character(0)))
  list(title = "Cox Regression", items = items, n = n)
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
  bycols <- lapply(by, function(nm) pu_raw(nm)[rows])
  gi <- if (length(by)) pu_group_index(bycols) else list(id = rep(1L, length(rows)), first = 1L, n = 1L)
  fns <- list(
    mean = function(x) if (length(x)) mean(x) else NA_real_, sum = function(x) if (length(x)) sum(x) else NA_real_,
    sd = function(x) if (length(x) > 1) stats::sd(x) else NA_real_, median = function(x) if (length(x)) stats::median(x) else NA_real_,
    min = function(x) if (length(x)) min(x) else NA_real_, max = function(x) if (length(x)) max(x) else NA_real_)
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
        v <- x[gi$id == g]
        if (fn == "n") return(as.numeric(sum(!is.na(v))))
        if (fn == "nmiss") return(as.numeric(sum(is.na(v))))
        as.numeric(fns[[fn]](v[!is.na(v)]))
      }, numeric(1))
      put(a$name, vals, sprintf("%s 的%s", a$src, FN_LABEL[[fn]]))
    }
  }
  if (!is.null(o$count) && nzchar(o$count)) put(o$count, as.numeric(tabulate(gi$id, gi$n)), "觀察值個數")
  list(n = if (expand) n_all else gi$n, vars = out)
}

# 寬轉長（SPSS VARSTOCASES）：把多個變數疊成一個變數，另加一個索引變數
pu_op_tolong <- function(o) {
  keep <- as.character(unlist(o$keep)); stack <- as.character(unlist(o$stack))
  if (length(stack) < 2) stop("PU_RESHAPEFEW", call. = FALSE)
  rows <- pu_filter_rows()
  k <- length(stack); n <- length(rows)
  cols <- lapply(stack, function(nm) pu_raw(nm)[rows])
  if (!all(vapply(cols, is.numeric, logical(1)))) cols <- lapply(cols, as.character)
  val <- as.vector(t(do.call(cbind, cols)))
  if (all(vapply(cols, is.numeric, logical(1)))) val <- as.numeric(val)
  idx <- rep(seq_len(k), times = n)
  src <- rep(seq_len(n), each = k)
  sel <- if (isTRUE(o$dropMissing)) !is.na(val) else rep(TRUE, length(val))
  out <- lapply(keep, function(nm) pu_out_var(nm, pu_raw(nm)[rows][src][sel], "", .pu$meta[[nm]]$type))
  out[[length(out) + 1]] <- pu_out_var(o$indexName, as.numeric(idx[sel]), "", "numeric",
    lapply(seq_len(k), function(i) list(value = i, label = stack[i])))
  out[[length(out) + 1]] <- pu_out_var(o$valueName, val[sel])
  list(n = sum(sel), vars = out)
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
    r <- switch(o$op, aggregate = pu_op_aggregate(o), tolong = pu_op_tolong(o), towide = pu_op_towide(o), stop("PU_BADOP", call. = FALSE))
    list(ok = TRUE, n = r$n, vars = r$vars)
  }, error = function(e) list(ok = FALSE, error = conditionMessage(e)))
  pu_json(out)
}
