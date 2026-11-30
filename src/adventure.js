import { equalTo, get, limitToLast, onValue, orderByChild, push, query, ref, remove, set } from 'firebase/database';
import { database } from './firebase.js';
import { PHOTO_QUEST_PROMPTS } from './photo-quest.js';

export const MAP_PINGS = {
  water: { label: 'Need water', emoji: '💧' },
  photo: { label: 'Photo op', emoji: '📸' },
  wait: { label: 'Wait up', emoji: '✋' },
  wildlife: { label: 'Wildlife spotted', emoji: '🦌' },
  comment: { label: 'Comment', emoji: '💬' }
};

export function listenToCheckpoints(teamId, callback, onError) {
  return onValue(ref(database, `teamCheckpoints/${teamId}`), (snapshot) => {
    const records = snapshot.val() || {};
    callback(Object.entries(records).map(([id, checkpoint]) => ({ id, ...checkpoint })));
  }, onError);
}

export function listenToCheckpointClaims(teamId, callback, onError) {
  return onValue(ref(database, `checkpointClaims/${teamId}`), (snapshot) => {
    callback(snapshot.val() || {});
  }, onError);
}

export async function createCheckpoint(teamId, user, details) {
  const checkpointRef = push(ref(database, `teamCheckpoints/${teamId}`));
  const checkpoint = {
    title: details.title.trim(),
    clue: details.clue.trim(),
    latitude: details.latitude,
    longitude: details.longitude,
    visibility: details.hidden ? 'hidden' : 'visible',
    createdBy: user.uid,
    createdAt: Date.now()
  };
  await set(checkpointRef, checkpoint);
  return { id: checkpointRef.key, ...checkpoint };
}

export async function claimCheckpoint(teamId, checkpoint, user) {
  const claimRef = ref(database, `checkpointClaims/${teamId}/${checkpoint.id}/${user.uid}`);
  const existing = await get(claimRef);
  if (existing.exists()) return false;
  await set(claimRef, {
    userId: user.uid,
    displayName: user.displayName,
    claimedAt: Date.now()
  });
  return true;
}

export function listenToMapPings(teamId, callback, onError) {
  return onValue(ref(database, `teamPings/${teamId}`), (snapshot) => {
    const records = snapshot.val() || {};
    const pings = Object.entries(records)
      .map(([id, ping]) => ({ id, ...ping }))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20);
    callback(pings);
  }, onError);
}

export async function sendMapPing(teamId, user, pingType, comment = '') {
  const ping = MAP_PINGS[pingType];
  if (!ping) throw new Error('Choose a valid map ping.');
  const text = String(comment).trim();
  if (pingType === 'comment' && (!text || text.length > 240)) {
    throw new Error('Write a comment of 1–240 characters.');
  }
  const pingRef = push(ref(database, `teamPings/${teamId}`));
  const record = {
    type: pingType,
    userId: user.uid,
    displayName: user.displayName,
    emoji: ping.emoji,
    label: ping.label,
    createdAt: Date.now()
  };
  if (pingType === 'comment') record.comment = text;
  await set(pingRef, record);
  return { id: pingRef.key, ...record };
}

export function listenToTeamPhotos(teamId, callback, onError) {
  const photosQuery = query(
    ref(database, `teamPhotos/${teamId}`),
    orderByChild('createdAt'),
    limitToLast(12)
  );
  return onValue(photosQuery, (snapshot) => {
    const records = snapshot.val() || {};
    callback(Object.entries(records)
      .map(([id, photo]) => ({ id, ...photo }))
      .sort((a, b) => b.createdAt - a.createdAt));
  }, onError);
}

export function listenToPhotoQuestSubmissions(teamId, day, callback, onError) {
  return onValue(ref(database, `photoQuestSubmissions/${teamId}/${day}`), (snapshot) => {
    callback(snapshot.val() || {});
  }, onError);
}

export async function recordPhotoQuestSubmission(teamId, user, quest, photo) {
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(quest?.day || '');
  const validPrompt = PHOTO_QUEST_PROMPTS.some((prompt) => prompt.id === quest?.id || prompt.id === quest?.promptId);
  if (!validDay || !validPrompt || photo?.userId !== user.uid || !photo.id ||
    photo.questDay !== quest.day || photo.questPromptId !== quest.promptId) {
    throw new Error('The quest photo details are invalid. Please try taking the photo again.');
  }
  await set(ref(database, `photoQuestSubmissions/${teamId}/${quest.day}/${user.uid}`), {
    userId: user.uid,
    photoId: photo.id,
    promptId: quest.promptId,
    submittedAt: Date.now()
  });
}

function preparePhoto(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) throw new Error('This browser cannot prepare the selected photo.');
        const initialScale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
        let width = Math.max(1, Math.round(image.naturalWidth * initialScale));
        let height = Math.max(1, Math.round(image.naturalHeight * initialScale));
        let quality = 0.72;
        const compress = (attempt = 0) => {
          canvas.width = width;
          canvas.height = height;
          context.drawImage(image, 0, 0, width, height);
          canvas.toBlob(async (blob) => {
            if (!blob) {
              URL.revokeObjectURL(objectUrl);
              reject(new Error('Could not prepare the selected photo.'));
              return;
            }
            if (blob.size > 240 * 1024 && attempt < 7) {
              width = Math.max(1, Math.round(width * 0.82));
              height = Math.max(1, Math.round(height * 0.82));
              quality = Math.max(0.42, quality - 0.06);
              compress(attempt + 1);
              return;
            }
            URL.revokeObjectURL(objectUrl);
            if (blob.size > 240 * 1024) {
              reject(new Error('This photo is too large to compress for the team album.'));
              return;
            }
            try {
              resolve(await blobToDataUrl(blob));
            } catch (error) {
              reject(error);
            }
          }, 'image/jpeg', quality);
        };
        compress();
      } catch (error) {
        URL.revokeObjectURL(objectUrl);
        reject(error);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not open this image. Choose a JPEG, PNG, or another browser-supported photo.'));
    };
    image.src = objectUrl;
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not encode the photo for sharing.'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadTeamPhoto(teamId, user, file, quest = null) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Choose an image to share.');
  const imageData = await preparePhoto(file);
  const photoRef = push(ref(database, `teamPhotos/${teamId}`));
  const record = {
    userId: user.uid,
    displayName: user.displayName || 'Explorer',
    imageData,
    createdAt: Date.now()
  };
  if (quest) {
    recordQuestMetadata(quest);
    record.questDay = quest.day;
    record.questPromptId = quest.promptId;
  }
  await set(photoRef, record);

  const memberPhotos = await get(query(
    ref(database, `teamPhotos/${teamId}`),
    orderByChild('userId'),
    equalTo(user.uid)
  ));
  const ownPhotos = Object.entries(memberPhotos.val() || {})
    .sort((a, b) => a[1].createdAt - b[1].createdAt);
  const expiredPhotos = ownPhotos.slice(0, Math.max(0, ownPhotos.length - 3));
  try {
    await Promise.all(expiredPhotos.map(([id]) => remove(ref(database, `teamPhotos/${teamId}/${id}`))));
  } catch (error) {
    throw new Error(`Photo was shared, but older photos could not be pruned: ${error.message}`, { cause: error });
  }
  return { id: photoRef.key, ...record };
}

function recordQuestMetadata(quest) {
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(quest?.day || '');
  const validPrompt = PHOTO_QUEST_PROMPTS.some((prompt) => prompt.id === quest?.promptId);
  if (!validDay || !validPrompt) throw new Error('The selected photo quest is no longer valid.');
}
