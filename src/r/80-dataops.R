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
  FN_LABEL <- c(mean = pu_tx("Mean"), sum = pu_tx("Sum"), sd = pu_tx("Std. deviation"), median = pu_tx("Median"), min = pu_tx("Minimum"), max = pu_tx("Maximum"), n = pu_tx("Valid N"), nmiss = pu_tx("Missing N"), first = pu_tx("First value"), last = pu_tx("Last value"))
  for (a in o$aggs) {
    fn <- a$fn
    if (fn %in% c("first", "last")) {
      x <- pu_raw(a$src)[rows]
      vals <- unlist(lapply(seq_len(gi$n), function(g) { v <- x[gi$id == g]; v <- v[!is.na(v)]; if (!length(v)) NA else if (fn == "first") v[1] else v[length(v)] }))
      put(a$name, vals, sprintf(pu_tx("%2$s of %1$s"), a$src, FN_LABEL[[fn]]), .pu$meta[[a$src]]$type)
    } else {
      x <- pu_column(a$src, "numeric")[rows]
      vals <- vapply(seq_len(gi$n), function(g) {
        v <- x[gi$id == g]; w <- wt[gi$id == g]
        if (fn == "n") return(as.numeric(sum(w[!is.na(v)])))
        if (fn == "nmiss") return(as.numeric(sum(w[is.na(v)])))
        as.numeric(fns[[fn]](v[!is.na(v)], w[!is.na(v)]))
      }, numeric(1))
      put(a$name, vals, sprintf(pu_tx("%2$s of %1$s"), a$src, FN_LABEL[[fn]]))
    }
  }
  if (!is.null(o$count) && nzchar(o$count)) put(o$count, as.numeric(tapply(wt, factor(gi$id, levels = seq_len(gi$n)), sum)), if (weighted) pu_tx("Number of cases (weighted)") else pu_tx("Number of cases"))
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
  out <- list(pu_out_var("CASE_LBL", vars, pu_tx("Original variable name"), "text"))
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
