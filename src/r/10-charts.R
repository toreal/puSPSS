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
    else if (kind == "scatter3d") { roles[[sp$x]] <- "numeric"; roles[[sp$y]] <- "numeric"; roles[[sp$z]] <- "numeric"; if (has("group")) roles[[sp$group]] <- "factor" }
    else stop("PU_BADCHART")
    if (kind %in% c("hist", "scatter", "barx", "line", "area") && has("group")) roles[[sp$group]] <- "factor"
    if (has("panel") && kind != "scatmat") roles[[sp$panel]] <- "factor"
    stat <- if (is.null(sp$stat) || !nzchar(sp$stat)) "count" else sp$stat
    if (kind %in% c("barx", "line", "area") && !(stat %in% c("count", "percent")) && !has("y")) stop("PU_CHARTNEEDY")
    STAT_LABEL <- c(count = pu_tx("Count"), percent = pu_tx("Percent (%)"), mean = pu_tx("Mean"), median = pu_tx("Median"), sum = pu_tx("Sum"))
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
    if (kind == "scatter3d") {
      # 3D 散佈圖由前端（three.js）繪製：這裡只挑出有效的觀察值，並計算迴歸平面 z = b0 + b1 x + b2 y
      keep <- stats::complete.cases(d)
      rows <- .pu$cur_rows[keep]
      d <- d[keep, , drop = FALSE]
      if (nrow(d) < 3) stop("PU_FEWDATA")
      if (nrow(d) > 50000) stop("PU_3DBIG")
      x <- d[[col(sp$x)]]; y <- d[[col(sp$y)]]; z <- d[[col(sp$z)]]
      plane <- NULL
      if (isTRUE(sp$plane)) {
        fit <- tryCatch(stats::lm(z ~ x + y), error = function(e) NULL)
        cf <- if (is.null(fit)) NULL else unname(stats::coef(fit))
        if (!is.null(cf) && length(cf) == 3 && all(is.finite(cf))) plane <- list(b0 = cf[1], b1 = cf[2], b2 = cf[3], r2 = summary(fit)$r.squared)
      }
      lab <- function(k, v) if (has(k)) sp[[k]] else pu_label(v)
      item <- list(type = "plot3d", name = "chart", title = if (has("title")) sp$title else "",
                   x = I(x), y = I(y), z = I(z), rows = I(rows),
                   labels = list(x = lab("xlab", sp$x), y = lab("ylab", sp$y), z = lab("zlab", sp$z)),
                   plane = plane, drop = isTRUE(sp$drop), size = if (is.numeric(sp$size)) sp$size else 1,
                   width = if (is.null(sp$width)) 520 else sp$width, height = if (is.null(sp$height)) 420 else sp$height)
      if (has("group")) {
        g <- d[[col(sp$group)]]
        item$g <- I(as.integer(g) - 1L)
        item$levels <- I(levels(g))
        item$labels$group <- pu_label(sp$group)
      }
      return(list(n = nrow(d), items = list(item)))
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
          if (pos == "fill") ylab <- pu_tx("Proportion")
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
        ylab <- pu_tx("Density")
      } else {
        p <- p + gg$geom_histogram(bins = bins, fill = FILL, colour = LINE, linewidth = 0.3)
        ylab <- pu_tx("Count")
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
        ylab <- pu_tx("Percent (%)")
      } else {
        p <- gg$ggplot(d, gg$aes(x = .data[[col(sp$x)]])) +
          gg$geom_bar(fill = FILL, colour = LINE, linewidth = 0.3, width = 0.7)
        if (isTRUE(st$labels)) p <- p + gg$geom_text(stat = "count", gg$aes(label = after_stat(count)), vjust = if (flip) 0.5 else -0.5, hjust = if (flip) -0.2 else 0.5, size = 3.4)
        ylab <- pu_tx("Count")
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
      ylab <- paste0(pu_label(sp$y), if (identical(sp$error, "se")) pu_tx(" (mean ± SE)") else if (identical(sp$error, "none")) pu_tx(" (mean)") else pu_tx(" (mean and 95% CI)"))
    } else if (kind == "qq") {
      x <- d[[col(sp$x)]]; d <- d[!is.na(x), , drop = FALSE]
      if (nrow(d) < 3) stop("PU_FEWDATA")
      p <- gg$ggplot(d, gg$aes(sample = .data[[col(sp$x)]])) + gg$stat_qq(shape = 1, size = 2, colour = LINE) + gg$stat_qq_line(colour = "black")
      xlab <- pu_tx("Theoretical quantiles"); ylab <- pu_label(sp$x)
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
