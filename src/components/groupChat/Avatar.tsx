import React, { useState } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { initialsOf, senderColor } from '../../lib/groupChat/senderStyle';

// Chat avatar: the profile photo when there is one, else initials on the
// sender's stable colour. Most users have no profilePictureUrl, so initials are
// the main path and the photo is a bonus. A photo that fails to load (dead link,
// offline) falls back to initials instead of leaving an empty grey circle.
// Takes primitives only so it stays cheap inside memoised bubbles.
const Avatar = React.memo(function Avatar({ uri, name, seed, size = 32 }: {
  uri?: string;
  name: string;
  seed: string;
  size?: number;
}) {
  // Remember WHICH uri failed (not a boolean) so a later, different photo for the
  // same row gets its own attempt.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showImage = !!uri && failedUri !== uri;
  const box = { width: size, height: size, borderRadius: size / 2 };

  if (showImage) {
    return (
      <Image
        source={{ uri }}
        style={[av.base, box]}
        onError={() => setFailedUri(uri || null)}
        accessibilityIgnoresInvertColors
      />
    );
  }
  return (
    <View style={[av.base, box, { backgroundColor: senderColor(seed || name) }]}>
      <Text style={[av.text, { fontSize: size * 0.4 }]} allowFontScaling={false}>{initialsOf(name)}</Text>
    </View>
  );
});

export default Avatar;

const av = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  text: { color: '#fff', fontWeight: '700' },
});
