# puStat R runtime — 所有統計計算與繪圖皆在此層進行，前端不做任何統計計算。
# 由計算介面 (src/engine) 於 R 啟動後載入。

.pu <- new.env()
.pu$raw <- list()      # id -> 原始向量 (numeric 或 character)
.pu$filter <- NULL     # logical 向量或 NULL
.pu$meta <- list()     # name -> 變數定義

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

# roles: 具名 list，name -> role
pu_frame <- function(roles) {
  cols <- list()
  for (nm in names(roles)) cols[[nm]] <- pu_column(nm, roles[[nm]])
  n <- if (length(.pu$raw)) length(.pu$raw[[1]]) else 0L
  df <- if (length(cols)) {
    structure(cols, class = "data.frame", row.names = seq_len(n))
  } else {
    data.frame(row.names = seq_len(n))
  }
  if (!is.null(.pu$filter) && length(.pu$filter) == n) {
    keep <- .pu$filter
    keep[is.na(keep)] <- FALSE
    df <- df[keep, , drop = FALSE]
    for (nm in names(df)) if (is.factor(df[[nm]])) df[[nm]] <- droplevels(df[[nm]])
    rownames(df) <- NULL
  }
  df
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

# req: { fn, args, roles }
pu_run <- function(req_json) {
  req <- jsonlite::fromJSON(req_json, simplifyVector = FALSE)
  trace <- character(0)
  out <- tryCatch({
    df <- pu_frame(req$roles)
    args <- lapply(req$args, pu_simplify)
    # JSON 的 null 表示「明確傳入 NULL」（例如 cfa 的 resCov 沒有預設值）；空陣列則略過該參數
    nulls <- names(req$args)[vapply(req$args, is.null, logical(1))]
    args <- Filter(function(a) length(a) > 0, args)
    for (nm in nulls) args[nm] <- list(NULL)
    fn <- getExportedValue("jmv", req$fn)
    warns <- character(0)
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
    # 分析附屬的圖表改用灰階配色（規格：單一配色，印成黑白仍可辨識）
    tryCatch({
      priv <- res$options$.__enclos_env__$private
      priv$.theme <- "minimal"
      priv$.palette <- "Greys"
    }, error = function(e) NULL)
    ser <- pu_ser(res)
    list(ok = TRUE, n = nrow(df), title = res$title,
         items = if (is.null(ser)) list() else ser$items,
         warnings = as.list(unique(warns)))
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
    df <- pu_frame(roles)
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
    list(ok = TRUE, n = nrow(d), items = list(list(type = "image", name = "chart", title = "", svg = as.character(s()), width = w, height = h)), warnings = list())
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
