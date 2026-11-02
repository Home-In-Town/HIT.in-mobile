import React from 'react';
import { View } from 'react-native';

// Each group is its own rounded cream card now (see GroupRow), so the gap
// between two rows is plain space. Previously this drew a 1px hairline divider
// (colors.line, marginLeft 64) that belonged to the old flat single-list look —
// a divider between separate cards reads as a stray line, so it is now a 10px
// spacer instead.
const RoomSeparator = () => <View style={{ height: 10 }} />;

export default RoomSeparator;
