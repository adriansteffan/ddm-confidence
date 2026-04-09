setwd(dirname(rstudioapi::getSourceEditorContext()$path))
library(tidyverse)

read_all <- function(pattern) {
  list.dirs("data", recursive = FALSE) %>%
    map_dfr(function(d) {
      f <- list.files(d, pattern = pattern, full.names = TRUE)
      if (length(f) != 1) return(tibble())
      parts <- strsplit(basename(f), "\\.")[[1]]
      read_csv(f, show_col_types = FALSE) %>%
        mutate(sessionID = parts[2])
    })
}

session    <- read_all("^session\\.")
rdk        <- read_all("^rdk\\.")
confidence <- read_all("^confidence\\.")


rdk_main <- rdk %>%
  filter(!str_starts(trial_name, "p")) %>%
  left_join(session, by = "sessionID")

conf_main <- confidence %>%
  filter(!str_starts(trial_name, "p")) %>%
  left_join(rdk_main %>% select(sessionID, trialId, condition, coherence, direction, correct),
            by = c("sessionID", "trialId"))

rdk_main %>%
  filter(!is.na(rt)) %>%
  ggplot(aes(x = rt, fill = condition)) +
  geom_histogram(binwidth = 50, alpha = 0.9) +
  facet_wrap(~condition, ncol = 1, labeller = labeller(condition = str_to_title)) +
  labs(title = "RT Distribution by Condition", x = "RT (ms)", y = "Count") +
  theme_minimal(base_size = 8) + theme(legend.position = "none")

rdk_main %>%
  filter(!is.na(rt)) %>%
  ggplot(aes(x = factor(coherence), y = rt, fill = condition)) +
  geom_boxplot(alpha = 0.9) +
  labs(title = "RT by Coherence and Condition", x = "Coherence", y = "RT (ms)") +
  theme_minimal(base_size = 8)

rdk_main %>%
  filter(!is.na(rt)) %>%
  group_by(condition, coherence) %>%
  summarise(accuracy = mean(correct), n = n(), .groups = "drop") %>%
  ggplot(aes(x = factor(coherence), y = accuracy, fill = condition)) +
  geom_col(position = "dodge", alpha = 0.9) +
  geom_hline(yintercept = 0.5, linetype = "dashed", alpha = 0.5) +
  scale_y_continuous(labels = scales::percent, limits = c(0, 1)) +
  labs(title = "Accuracy by Coherence and Condition", x = "Coherence", y = "Accuracy") +
  theme_minimal(base_size = 8)

conf_main %>%
  filter(!is.na(userConfidence)) %>%
  ggplot(aes(x = userConfidence, fill = condition)) +
  geom_histogram(binwidth = 2, alpha = 0.9) +
  facet_wrap(~condition, ncol = 1, labeller = labeller(condition = str_to_title)) +
  labs(title = "Confidence Distribution by Condition", x = "Confidence (%)", y = "Count") +
  theme_minimal(base_size = 8) + theme(legend.position = "none")

conf_main %>%
  filter(!is.na(userConfidence)) %>%
  ggplot(aes(x = factor(correct), y = userConfidence, fill = condition)) +
  geom_boxplot(alpha = 0.9) +
  labs(title = "Confidence by Correctness and Condition", x = "Correct", y = "Confidence (%)") +
  theme_minimal(base_size = 8)
