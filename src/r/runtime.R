# puStat R runtime — 所有統計計算與繪圖皆在此層進行，前端不做任何統計計算。
# 由計算介面 (src/engine) 於 R 啟動後載入。

.pu <- new.env()
.pu$raw <- list()      # id -> 原始向量 (numeric 或 character)
.pu$filter <- NULL     # logical 向量或 NULL
.pu$meta <- list()     # name -> 變數定義
.pu$split <- character(0)  # 分割檔案：分組變數名稱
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
  .pu$weight <- if (is.null(o$weight) || !nzchar(o$weight)) NULL else o$weight
  invisible(NULL)
}

pu_nrow <- function() if (length(.pu$raw)) length(.pu$raw[[1]]) else 0L

# 納入分析的原始列號：先套用篩選，再依加權變數把每一列重複「加權值」次（次數加權）。
# 加權值遺漏、為零或負數的觀察值不納入；非整數的加權值四捨五入為整數。
pu_rows <- function() {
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
    r <- floor(w + 0.5)
    ok <- !is.na(r) & r > 0
    if (any(!is.na(w) & w > 0 & abs(w - r) > 1e-8)) .pu$row_note <- "PU_WEIGHT_ROUNDED"
    if (sum(r[ok]) > 1e6) stop("PU_WEIGHTBIG", call. = FALSE)
    rows <- rep(rows[ok], times = r[ok])
  }
  rows
}

# roles: 具名 list，name -> role；rows: 納入的原始列號（可重複）
pu_frame <- function(roles, rows = pu_rows()) {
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
    list(title = title, rows = rows[i])
  })
}

# 依「分割檔案」設定執行 fun(df)。fun 回傳 list(title, items, saved, n)；
# 分割時每一組各執行一次，結果包成以組別為標題的群組；某一組失敗不影響其他組。
# saved: list(list(name, label, values))，values 與 df 的列對齊，這裡轉回與原始資料列對齊。
pu_each <- function(roles, fun) {
  rows <- pu_rows()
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
  for (k in seq_along(groups)) {
    g <- groups[[k]]
    r <- tryCatch(fun(pu_frame(roles, g$rows)), error = function(e) list(error = conditionMessage(e)))
    if (!is.null(r$error)) {
      sub <- list(list(type = "text", name = "pu_error", title = "", content = r$error))
    } else {
      sub <- r$items
      if (is.null(title)) title <- r$title
      put_saved(r$saved, g$rows)
      n <- n + (if (is.null(r$n)) length(g$rows) else r$n)
    }
    if (length(sub)) items[[length(items) + 1]] <- list(type = "group", name = paste0("split", k), title = g$title, items = sub)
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
      if (custom) return(res)
      # 分析附屬的圖表改用灰階配色（規格：單一配色，印成黑白仍可辨識）
      tryCatch({
        priv <- res$options$.__enclos_env__$private
        priv$.theme <- "minimal"
        priv$.palette <- "Greys"
      }, error = function(e) NULL)
      ser <- pu_ser(res)
      list(title = res$title, items = if (is.null(ser)) list() else ser$items)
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
      legend.position = "bottom"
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
    else stop("PU_BADCHART")
    draw <- function(df) {
    names_in <- names(df)
    d <- stats::setNames(df, paste0("v", seq_along(df)))
    col <- function(nm) paste0("v", match(nm, names_in))
    xlab <- NULL; ylab <- NULL
    if (kind == "hist") {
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
      p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]], y = .data[[col(sp$y)]])) +
        gg$geom_point(shape = 1, size = 2, colour = LINE)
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
    p <- p + gg$labs(x = xlab, y = ylab, title = if (has("title")) sp$title else NULL) + pu_theme()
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

pu_an_kmeans <- function(data, vars, k = 3, standardize = FALSE, anova = TRUE, dist = FALSE, plot = FALSE) {
  k <- as.integer(k)
  m <- pu_cluster_matrix(data, vars, standardize)
  xs <- m$x
  n <- nrow(xs)
  if (n <= k || nrow(unique(xs)) < k) stop("PU_CLUSTFEW", call. = FALSE)
  # 起始中心為隨機抽取；固定亂數種子並取 25 組起始值中最佳者，讓每次執行的結果相同
  old <- if (exists(".Random.seed", envir = globalenv())) get(".Random.seed", envir = globalenv()) else NULL
  on.exit(if (is.null(old)) suppressWarnings(rm(".Random.seed", envir = globalenv())) else assign(".Random.seed", old, envir = globalenv()))
  set.seed(20240101)
  km <- stats::kmeans(xs, centers = k, nstart = 25, iter.max = 100)
  # 集群編號依第一個變數的中心由小到大重新排列，方便解讀
  ord <- order(km$centers[, 1], seq_len(k))
  cl <- match(km$cluster, ord)
  centers <- km$centers[ord, , drop = FALSE]
  note <- if (isTRUE(standardize)) "Variables were standardized (z scores) before clustering" else character(0)
  items <- list(
    pu_cluster_centers("centers", "Final Cluster Centers", centers, vars, note),
    pu_cluster_sizes(cl, k, sum(!m$ok))
  )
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

pu_an_hclust <- function(data, vars, method = "average", k = 3, standardize = FALSE, schedule = TRUE, means = TRUE, dendPlot = TRUE) {
  k <- as.integer(k)
  rows_in <- .pu$cur_rows
  m <- pu_cluster_matrix(data, vars, standardize)
  xs <- m$x
  n <- nrow(xs)
  if (n <= k || n < 3) stop("PU_CLUSTFEW", call. = FALSE)
  if (n > 2000) stop("PU_CLUSTBIG", call. = FALSE)
  # 觀察值編號採資料檢視的列號
  case <- if (length(rows_in) == nrow(data)) rows_in[m$ok] else seq_len(n)
  hm <- switch(method, average = "average", single = "single", complete = "complete", centroid = "centroid", median = "median", ward = "ward.D",
               stop("PU_BADMETHOD", call. = FALSE))
  # 距離量數為歐氏距離平方（SPSS 階層集群的預設）
  hc <- stats::hclust(stats::dist(xs)^2, method = hm)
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
    show <- if (nm > 60) seq.int(nm - 29, nm) else seq_len(nm)
    rows <- lapply(show, function(s) list(s, c1[s], c2[s], coef[s], f1[s], f2[s], nxt[s]))
    items[[length(items) + 1]] <- pu_tbl("schedule", "Agglomeration Schedule", list(
      pu_col("stage", "Stage", "integer"),
      pu_col("c1", "Cluster 1", "integer", superTitle = "Cluster Combined"), pu_col("c2", "Cluster 2", "integer", superTitle = "Cluster Combined"),
      pu_col("coef", "Coefficients"),
      pu_col("f1", "Cluster 1", "integer", superTitle = "Stage Cluster First Appears"), pu_col("f2", "Cluster 2", "integer", superTitle = "Stage Cluster First Appears"),
      pu_col("next", "Next Stage", "integer")
    ), rows, c(
      if (nm > 60) sprintf("Only the last 30 of %d stages are shown", nm) else character(0),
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
         ylab = if (method == "ward") "合併距離（Ward）" else "合併距離（歐氏距離平方）", cex = if (n <= 30) 0.85 else 0.6, cex.axis = 0.85, cex.lab = 0.95)
    if (k >= 2) tryCatch(stats::rect.hclust(hc, k = k, border = "grey45"), error = function(e) NULL)
    grDevices::dev.off()
    items[[length(items) + 1]] <- list(type = "image", name = "dend", title = "Dendrogram", svg = as.character(s()), width = w, height = h)
  }
  member <- rep(NA_real_, nrow(data)); member[m$ok] <- cl
  list(title = "Hierarchical Cluster Analysis", items = items,
       saved = list(list(name = "集群", label = sprintf("階層集群成員（%d 群）", k), values = member)))
}
