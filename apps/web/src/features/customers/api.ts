/** The customer master reads the audited customer RPCs through the shared data layer. */
export {
  CUSTOMER_LIST_PAGE_SIZE, loadCustomerClientPage, loadCustomerProfileRead, loadCustomerInteractionPage, loadCustomerList, loadCustomerListFilters,
  loadCustomerProfile, loadCustomerTimeline, loadCustomerTimelinePage, CUSTOMER_TIMELINE_PAGE_SIZE, loadCustomerReviewList, decideCustomerReview, setCustomerDataReview, loadCustomerReviewQueue,
  loadCustomerTableFields, loadCustomerTableValues, loadCustomerDataSuggest, loadCustomerDataWords, loadCustomerDataCounts, loadCustomerDataWhy, loadCustomerSavedFilters, loadCustomerSavedCounts, previewCustomerSavedFilter, saveCustomerSavedFilter, revertCustomerSavedFilter, loadCustomerSavedPage, acceptCustomerSavedPlaces,
  chooseCustomerSavedFilter, loadCustomerKeptOutMatches, loadCustomerKeptOutTags, loadCustomerFoundPlaces, loadCustomerFoundPlace, loadCustomerRejectedWords, rejectCustomerSearchWord,
  loadCustomerEditForm, loadCustomerEditValues, saveCustomerEdits, undoCustomerSave, loadCustomerPlaceLevels, revertCustomerEdit, loadCustomerEditHistory,
  loadCustomerMergeCandidates, loadCustomerMergeCompare, mergeCustomers, loadCustomerMerges, undoCustomerMerge,
  loadCustomerRelationships, loadCustomerFamilyLinks, updateCustomerFamilyLink, changeCustomerFamily, setCustomerReferrer, undoCustomerRelationshipEdit,
  loadCustomerViewPrefs, saveCustomerViewPrefs, saveCustomerColumnSets, loadCustomerFieldCounts, loadCustomerSourcesSummary,
  startCustomerExport, prepareCustomerExport, loadCustomerExportRows, finishCustomerExport, loadCustomerExportHistory,
  loadCustomerStdOverview, loadCustomerStdQueue, decideCustomerStd, loadCustomerStdRules, endCustomerStdRule, reviewCustomerStdDraft,
  setCustomerStdPolicy, reprocessCustomerStd, loadCustomerRefValues, saveCustomerRefValue,
  loadCustomerStdAiSuggestions, reviewCustomerStdAi, askCustomerStdAi, loadCustomerStdAiProgress, setCustomerStdAi, editCustomerStdAi, loadCustomerStdAiSuggestionIds,
  loadCustomerStdRulesOverview, setCustomerStdRulesAuto, loadCustomerNameReview, decideCustomerName,
  loadCustomerStdBoard, applyCustomerStdRuleFix, loadCustomerStdBoardKeys, applyCustomerStdRuleFixes,
  askCustomerDupAi, loadCustomerRuleMergeItems, mergeCustomerRulePairs, unmergeCustomerRulePairs,
  loadCustomerRuleReview, loadCustomerRuleItems, decideCustomerRuleItems, decideCustomerRule, undoCustomerRuleBatch, type CustomerRuleAction,
  verifyCustomer, withdrawCustomerVerification, loadTrustedSources, previewTrustedSource, setTrustedSource, removeTrustedSource, loadVerificationOverview,
} from "@jewelos/data/customers/api";
export type {
  CustomerAnswer, CustomerAppointment, CustomerClientPage, CustomerFollowUp, CustomerInteractionPage, CustomerProduct,
  CustomerProfile, CustomerTimelineEntry, CustomerTimelineFilter, CustomerTimelineKind, CustomerTimelinePage, CustomerReviewItem, CustomerReviewResult, CustomerReviewSide,
  CustomerReviewQueueItem, CustomerReviewQueueKind, CustomerReviewQueuePage, CustomerTableValue, CustomerFieldStandard,
  CustomerStdOverview, CustomerStdField, CustomerStdQueue, CustomerStdQueueItem, CustomerStdDecision, CustomerStdRule, CustomerRefValue, CustomerRefOption,
  CustomerStdAiSuggestion, CustomerStdAiSuggestions, CustomerStdAiOutput, CustomerStdAiProgress, CustomerStdRulesOverview, CustomerStdRulesField, CustomerNameReason, CustomerNameReview, CustomerNameReviewItem,
  CustomerStdBoard, CustomerStdBoardFilter, CustomerStdBoardItem, CustomerStdBoardStatus, CustomerStdBoardKey,
  CustomerExportPick, CustomerExportStart, CustomerExportHistoryItem, CustomerExportRowsPage,
} from "@jewelos/data/customers/api";
