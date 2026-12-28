// How a page names a stored lift moved to packages/view-models, which the mobile app names lifts
// with too (#3054), and so did how a lift picker matches what the lifter typed (#3168);
// re-exported here for web's importers.
export {
  isKnownLift,
  liftListing,
  liftMatchesQuery,
  matchedSpelling,
  nearMissLift,
  NO_CUSTOM_LIFTS,
  plannedLiftName,
  toCustomLiftName,
  type CustomLiftName,
} from '@lifting-logbook/view-models';
