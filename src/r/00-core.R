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

# 介面語系：R 端自行產生的文字（圖表座標軸、儲存的變數標籤）以英文為鍵。
# 預設用下面的中文對照；前端切換語言時以 pu_set_tx() 換成該語言的字典（英文為空字典，直接用鍵）。
.pu$tx_zh <- c(
  "Count" = "次數",
  "Percent (%)" = "百分比 (%)",
  "Mean" = "平均數",
  "Median" = "中位數",
  "Sum" = "總和",
  "Proportion" = "比例",
  "Density" = "密度",
  " (mean ± SE)" = "（平均數 ± 標準誤）",
  " (mean)" = "（平均數）",
  " (mean and 95% CI)" = "（平均數與 95% 信賴區間）",
  "Theoretical quantiles" = "理論分位數",
  "Cluster centers (z scores)" = "集群中心（Z 分數）",
  "Cluster centers" = "集群中心",
  "Cluster" = "集群",
  "K-means cluster membership (%d clusters)" = "K 平均數集群成員（%d 群）",
  "Squared Euclidean distance" = "歐氏距離平方",
  "Euclidean distance" = "歐氏距離",
  "City-block distance" = "城市街區距離",
  "Chebychev distance" = "Chebychev 距離",
  "Minkowski distance" = "Minkowski 距離",
  "1 − Pearson correlation" = "1 − Pearson 相關",
  "1 − cosine" = "1 − 餘弦",
  "Fusion distance (Ward)" = "合併距離（Ward）",
  "Fusion distance (%s)" = "合併距離（%s）",
  "Hierarchical cluster membership (%d clusters)" = "階層集群成員（%d 群）",
  "PredictedGroup" = "預測組別",
  "Predicted group from discriminant analysis (%s)" = "區別分析的預測組別（%s）",
  "DiscScore1" = "區別分數1",
  "Scores on discriminant function 1" = "區別函數 1 的分數",
  "Function 1" = "函數 1",
  "Function 2" = "函數 2",
  "Cumulative survival probability" = "累積存活機率",
  "Std. deviation" = "標準差",
  "Minimum" = "最小值",
  "Maximum" = "最大值",
  "Valid N" = "有效個數",
  "Missing N" = "遺漏個數",
  "First value" = "第一個值",
  "Last value" = "最後一個值",
  "%2$s of %1$s" = "%s 的%s",
  "Number of cases (weighted)" = "觀察值個數（加權）",
  "Number of cases" = "觀察值個數",
  "Original variable name" = "原本的變數名稱"
)
.pu$tx <- .pu$tx_zh
pu_set_tx <- function(json) {
  d <- if (is.null(json)) NULL else jsonlite::fromJSON(json, simplifyVector = FALSE)
  .pu$tx <- if (is.null(d)) .pu$tx_zh else unlist(d)
  invisible(NULL)
}
pu_tx <- function(s) {
  if (is.null(.pu$tx)) return(s)
  v <- .pu$tx[s]
  if (is.na(v)) s else unname(v)
}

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
    if (isTRUE(.pu$w_direct)) {
      # 直接以加權值計算的分析：不重複資料列，加權值由分析函數自行取用
      .pu$row_note <- "PU_WEIGHT_DIRECT"
      return(rows[ok])
    }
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
    # 加權值有小數、且這項分析有直接加權的版本時，改由本系統計算
    direct <- !custom && !is.null(PU_WEIGHTED[[req$fn]]) && pu_weight_fractional()
    .pu$w_direct <- direct
    on.exit(.pu$w_direct <- FALSE, add = TRUE)
    one <- function(df) {
      if (direct) {
        force(df)  # pu_frame 在這裡才真正執行並記下列號
        w <- pu_column(.pu$weight, "numeric")[.pu$cur_rows]
        return(do.call(PU_WEIGHTED[[req$fn]], c(list(data = df, w = w), args)))
      }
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
