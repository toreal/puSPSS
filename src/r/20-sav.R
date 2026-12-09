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
